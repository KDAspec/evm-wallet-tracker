import {
  Contract,
  formatUnits,
  getAddress,
  id,
  Interface,
  JsonRpcProvider,
  type Block,
  type Log,
  type TransactionResponse,
} from "ethers";
import { getChainMeta } from "../config/chains";
import type { AddressStore } from "../storage/address.store";
import type {
  ChainKey,
  ChainMeta,
  ChainRpcConfig,
  ChainRuntimeStatus,
  TokenMeta,
  TransferDirection,
  TransferEventHandler,
  WalletTransferEvent,
} from "../types";

const ERC20_ABI: readonly string[] = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function name() view returns (string)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
] as const;

const TRANSFER_TOPIC: string = id("Transfer(address,address,uint256)");
const TRANSFER_INTERFACE: Interface = new Interface(ERC20_ABI);

const TOKEN_META_CACHE_LIMIT: number = 512;
const MAX_BLOCK_RETRIES: number = 3;
const RETRY_BASE_DELAY_MS: number = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve): void => {
    setTimeout(resolve, ms);
  });
}

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

type EmitFn = (event: WalletTransferEvent) => Promise<void>;

/**
 * Per-chain block listener. Isolated so one RPC failure never stops others.
 */
class ChainWatcher {
  private readonly chainMeta: ChainMeta;
  private readonly rpcUrl: string;
  private readonly addressStore: AddressStore;
  private readonly emitEvent: EmitFn;
  private readonly provider: JsonRpcProvider;
  private readonly tokenMetaCache: Map<string, TokenMeta>;
  private lastProcessedBlock: number;
  private isListening: boolean;
  private lastError: string | null;
  private blockListener: ((blockNumber: number) => void) | null;

  public constructor(
    config: ChainRpcConfig,
    addressStore: AddressStore,
    emitEvent: EmitFn
  ) {
    this.chainMeta = getChainMeta(config.key);
    this.rpcUrl = config.rpcUrl;
    this.addressStore = addressStore;
    this.emitEvent = emitEvent;
    this.provider = new JsonRpcProvider(this.rpcUrl, this.chainMeta.chainId, {
      staticNetwork: true,
    });
    this.tokenMetaCache = new Map();
    this.lastProcessedBlock = 0;
    this.isListening = false;
    this.lastError = null;
    this.blockListener = null;
  }

  public getKey(): ChainKey {
    return this.chainMeta.key;
  }

  public getStatus(): ChainRuntimeStatus {
    return {
      key: this.chainMeta.key,
      name: this.chainMeta.name,
      emoji: this.chainMeta.emoji,
      chainId: this.chainMeta.chainId,
      nativeSymbol: this.chainMeta.nativeSymbol,
      lastProcessedBlock: this.lastProcessedBlock,
      isRunning: this.isListening,
      error: this.lastError,
    };
  }

  public getChainMeta(): ChainMeta {
    return this.chainMeta;
  }

  public async start(): Promise<void> {
    if (this.isListening) {
      return;
    }

    try {
      const network = await this.provider.getNetwork();
      const detectedChainId: number = Number(network.chainId);

      if (detectedChainId !== this.chainMeta.chainId) {
        throw new Error(
          `RPC for ${this.chainMeta.key} returned chainId ${detectedChainId}, expected ${this.chainMeta.chainId}`
        );
      }

      const latestBlock: number = await this.provider.getBlockNumber();
      this.lastProcessedBlock = latestBlock;
      this.lastError = null;
      this.isListening = true;

      this.blockListener = (blockNumber: number): void => {
        void this.handleNewBlock(blockNumber);
      };
      this.provider.on("block", this.blockListener);

      console.log(
        `[blockchain:${this.chainMeta.key}] Connected to ${this.chainMeta.emoji} ${this.chainMeta.name} (chainId=${this.chainMeta.chainId}) @ block ${latestBlock}`
      );
    } catch (error: unknown) {
      this.isListening = false;
      const message: string =
        error instanceof Error ? error.message : String(error);
      this.lastError = message;
      throw new Error(
        `Failed to start ${this.chainMeta.key} watcher: ${message}`
      );
    }
  }

  public async stop(): Promise<void> {
    if (this.blockListener !== null) {
      try {
        this.provider.off("block", this.blockListener);
      } catch {
        // Provider may already be torn down.
      }
      this.blockListener = null;
    }

    this.isListening = false;

    try {
      this.provider.destroy();
    } catch {
      // Ignore destroy races on shutdown.
    }

    console.log(`[blockchain:${this.chainMeta.key}] Listener stopped.`);
  }

  private async handleNewBlock(blockNumber: number): Promise<void> {
    if (blockNumber <= this.lastProcessedBlock) {
      return;
    }

    const fromBlock: number = this.lastProcessedBlock + 1;

    for (let block = fromBlock; block <= blockNumber; block += 1) {
      try {
        await this.processBlockWithRetry(block);
        this.lastProcessedBlock = block;
        this.lastError = null;
      } catch (error: unknown) {
        const message: string =
          error instanceof Error ? error.message : String(error);
        this.lastError = message;
        console.error(
          `[blockchain:${this.chainMeta.key}] Failed to process block ${block}: ${message}`
        );
      }
    }
  }

  private async processBlockWithRetry(blockNumber: number): Promise<void> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= MAX_BLOCK_RETRIES; attempt += 1) {
      try {
        await this.processBlock(blockNumber);
        return;
      } catch (error: unknown) {
        lastError = error;
        const delay: number = RETRY_BASE_DELAY_MS * attempt;
        console.warn(
          `[blockchain:${this.chainMeta.key}] Block ${blockNumber} attempt ${attempt}/${MAX_BLOCK_RETRIES} failed; retrying in ${delay}ms`
        );
        await sleep(delay);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(String(lastError));
  }

  private async processBlock(blockNumber: number): Promise<void> {
    const block: Block | null = await this.provider.getBlock(blockNumber, true);
    if (block === null) {
      throw new Error(`Block ${blockNumber} not found`);
    }

    const timestamp: number = Number(block.timestamp);
    await this.scanNativeTransfers(block, timestamp);
    await this.scanErc20Transfers(blockNumber, timestamp);
  }

  private async scanNativeTransfers(
    block: Block,
    timestamp: number
  ): Promise<void> {
    const prefetched: readonly TransactionResponse[] =
      block.prefetchedTransactions;

    for (const tx of prefetched) {
      if (tx.value === 0n) {
        continue;
      }

      const from: string = getAddress(tx.from);
      const to: string | null =
        tx.to !== null && tx.to !== undefined ? getAddress(tx.to) : null;

      const watched: string | null = this.addressStore.matches(from, to);
      if (watched === null) {
        continue;
      }

      const direction: TransferDirection =
        watched.toLowerCase() === from.toLowerCase() ? "outgoing" : "incoming";

      const event: WalletTransferEvent = this.buildNativeEvent(
        tx.hash,
        block.number,
        timestamp,
        from,
        to ?? "0x0000000000000000000000000000000000000000",
        watched,
        tx.value,
        direction
      );

      await this.emitEvent(event);
    }
  }

  private async scanErc20Transfers(
    blockNumber: number,
    timestamp: number
  ): Promise<void> {
    const watched: readonly string[] = this.addressStore.list();
    if (watched.length === 0) {
      return;
    }

    const paddedAddresses: string[] = watched.map(
      (address: string): string =>
        `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`
    );

    const [outgoingLogs, incomingLogs] = await Promise.all([
      this.provider.getLogs({
        fromBlock: blockNumber,
        toBlock: blockNumber,
        topics: [TRANSFER_TOPIC, paddedAddresses],
      }),
      this.provider.getLogs({
        fromBlock: blockNumber,
        toBlock: blockNumber,
        topics: [TRANSFER_TOPIC, null, paddedAddresses],
      }),
    ]);

    const uniqueLogs: Map<string, Log> = new Map();
    for (const log of [...outgoingLogs, ...incomingLogs]) {
      const key: string = `${log.transactionHash}:${log.index}`;
      uniqueLogs.set(key, log);
    }

    for (const log of uniqueLogs.values()) {
      await this.handleErc20Log(log, timestamp);
    }
  }

  private async handleErc20Log(log: Log, timestamp: number): Promise<void> {
    try {
      const parsed = TRANSFER_INTERFACE.parseLog({
        topics: [...log.topics],
        data: log.data,
      });

      if (parsed === null || parsed.name !== "Transfer") {
        return;
      }

      const fromRaw: unknown = parsed.args.from;
      const toRaw: unknown = parsed.args.to;
      const valueRaw: unknown = parsed.args.value;

      if (
        typeof fromRaw !== "string" ||
        typeof toRaw !== "string" ||
        typeof valueRaw !== "bigint"
      ) {
        return;
      }

      const from: string = getAddress(fromRaw);
      const to: string = getAddress(toRaw);
      const value: bigint = valueRaw;

      if (value === 0n) {
        return;
      }

      const watched: string | null = this.addressStore.matches(from, to);
      if (watched === null) {
        return;
      }

      const direction: TransferDirection =
        watched.toLowerCase() === from.toLowerCase() ? "outgoing" : "incoming";

      const tokenAddress: string = getAddress(log.address);
      const tokenMeta: TokenMeta = await this.resolveTokenMeta(tokenAddress);
      const formattedValue: string = formatUnits(value, tokenMeta.decimals);

      const event: WalletTransferEvent = this.buildErc20Event(
        log.transactionHash,
        log.blockNumber,
        timestamp,
        from,
        to,
        watched,
        value,
        formattedValue,
        tokenMeta,
        direction
      );

      await this.emitEvent(event);
    } catch (error: unknown) {
      const message: string =
        error instanceof Error ? error.message : String(error);
      console.warn(
        `[blockchain:${this.chainMeta.key}] Skipping ERC-20 log ${log.transactionHash}:${log.index}: ${message}`
      );
    }
  }

  private buildNativeEvent(
    hash: string,
    blockNumber: number,
    timestamp: number,
    from: string,
    to: string,
    watchedAddress: string,
    rawValue: bigint,
    direction: TransferDirection
  ): WalletTransferEvent {
    return {
      hash,
      blockNumber,
      timestamp,
      chainKey: this.chainMeta.key,
      chainId: this.chainMeta.chainId,
      chainName: this.chainMeta.name,
      chainEmoji: this.chainMeta.emoji,
      direction,
      transferType: "native",
      from,
      to,
      watchedAddress,
      rawValue,
      formattedValue: formatUnits(rawValue, 18),
      symbol: this.chainMeta.nativeSymbol,
      tokenAddress: null,
      explorerTxUrl: `${this.chainMeta.explorerTxUrl}${hash}`,
      explorerAddressUrl: `${this.chainMeta.explorerAddressUrl}${watchedAddress}`,
    };
  }

  private buildErc20Event(
    hash: string,
    blockNumber: number,
    timestamp: number,
    from: string,
    to: string,
    watchedAddress: string,
    rawValue: bigint,
    formattedValue: string,
    tokenMeta: TokenMeta,
    direction: TransferDirection
  ): WalletTransferEvent {
    return {
      hash,
      blockNumber,
      timestamp,
      chainKey: this.chainMeta.key,
      chainId: this.chainMeta.chainId,
      chainName: this.chainMeta.name,
      chainEmoji: this.chainMeta.emoji,
      direction,
      transferType: "erc20",
      from,
      to,
      watchedAddress,
      rawValue,
      formattedValue,
      symbol: tokenMeta.symbol,
      tokenAddress: tokenMeta.address,
      explorerTxUrl: `${this.chainMeta.explorerTxUrl}${hash}`,
      explorerAddressUrl: `${this.chainMeta.explorerAddressUrl}${watchedAddress}`,
    };
  }

  private async resolveTokenMeta(tokenAddress: string): Promise<TokenMeta> {
    const cacheKey: string = tokenAddress.toLowerCase();
    const cached: TokenMeta | undefined = this.tokenMetaCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const contract: Contract = new Contract(
      tokenAddress,
      ERC20_ABI,
      this.provider
    );

    let symbol: string = "TOKEN";
    let decimals: number = 18;
    let name: string = "Unknown Token";

    try {
      const rawSymbol: unknown = await contract.symbol();
      if (typeof rawSymbol === "string" && rawSymbol.length > 0) {
        symbol = rawSymbol;
      }
    } catch {
      symbol = `TKN:${shortenAddress(tokenAddress)}`;
    }

    try {
      const rawDecimals: unknown = await contract.decimals();
      if (typeof rawDecimals === "bigint") {
        decimals = Number(rawDecimals);
      } else if (typeof rawDecimals === "number") {
        decimals = rawDecimals;
      }
    } catch {
      decimals = 18;
    }

    try {
      const rawName: unknown = await contract.name();
      if (typeof rawName === "string" && rawName.length > 0) {
        name = rawName;
      }
    } catch {
      name = symbol;
    }

    const meta: TokenMeta = {
      address: tokenAddress,
      symbol,
      decimals,
      name,
    };

    if (this.tokenMetaCache.size >= TOKEN_META_CACHE_LIMIT) {
      const firstKey: string | undefined = this.tokenMetaCache.keys().next()
        .value;
      if (firstKey !== undefined) {
        this.tokenMetaCache.delete(firstKey);
      }
    }

    this.tokenMetaCache.set(cacheKey, meta);
    return meta;
  }
}

/**
 * Multi-chain orchestrator. Runs independent watchers concurrently.
 */
export class BlockchainService {
  private readonly watchers: readonly ChainWatcher[];
  private readonly processedTxKeys: Set<string>;
  private handlers: TransferEventHandler[];
  private startedAt: number;
  private isListening: boolean;

  public constructor(
    rpcEndpoints: readonly ChainRpcConfig[],
    addressStore: AddressStore
  ) {
    if (rpcEndpoints.length === 0) {
      throw new Error("BlockchainService requires at least one RPC endpoint.");
    }

    this.processedTxKeys = new Set();
    this.handlers = [];
    this.startedAt = 0;
    this.isListening = false;

    this.watchers = rpcEndpoints.map(
      (endpoint: ChainRpcConfig): ChainWatcher =>
        new ChainWatcher(endpoint, addressStore, (event): Promise<void> =>
          this.dispatchEvent(event)
        )
    );
  }

  public onTransfer(handler: TransferEventHandler): void {
    this.handlers.push(handler);
  }

  public getStartedAt(): number {
    return this.startedAt;
  }

  public isRunning(): boolean {
    return this.isListening && this.watchers.some((w): boolean => w.getStatus().isRunning);
  }

  public getChainStatuses(): readonly ChainRuntimeStatus[] {
    return this.watchers.map((watcher: ChainWatcher): ChainRuntimeStatus =>
      watcher.getStatus()
    );
  }

  public getActiveChainMetas(): readonly ChainMeta[] {
    return this.watchers
      .filter((watcher: ChainWatcher): boolean => watcher.getStatus().isRunning)
      .map((watcher: ChainWatcher): ChainMeta => watcher.getChainMeta());
  }

  public getPrimaryExplorerAddressUrl(): string {
    const active: readonly ChainMeta[] = this.getActiveChainMetas();
    if (active.length > 0) {
      return active[0].explorerAddressUrl;
    }
    return getChainMeta("ethereum").explorerAddressUrl;
  }

  public async start(): Promise<void> {
    if (this.isListening) {
      return;
    }

    this.startedAt = Date.now();

    const results: PromiseSettledResult<void>[] = await Promise.allSettled(
      this.watchers.map(
        (watcher: ChainWatcher): Promise<void> => watcher.start()
      )
    );

    const started: string[] = [];
    const failed: string[] = [];

    results.forEach((result: PromiseSettledResult<void>, index: number): void => {
      const key: ChainKey = this.watchers[index].getKey();
      if (result.status === "fulfilled") {
        started.push(key);
      } else {
        const reason: unknown = result.reason;
        const message: string =
          reason instanceof Error ? reason.message : String(reason);
        failed.push(`${key}: ${message}`);
        console.error(`[blockchain] ${message}`);
      }
    });

    if (started.length === 0) {
      this.isListening = false;
      throw new Error(
        `Failed to start any chain watchers:\n${failed.join("\n")}`
      );
    }

    this.isListening = true;
    console.log(
      `[blockchain] Active networks (${started.length}/${this.watchers.length}): ${started.join(", ")}`
    );

    if (failed.length > 0) {
      console.warn(
        `[blockchain] Some networks failed to start and will be skipped: ${failed.join("; ")}`
      );
    }
  }

  public async stop(): Promise<void> {
    if (!this.isListening && this.watchers.every((w): boolean => !w.getStatus().isRunning)) {
      return;
    }

    await Promise.allSettled(
      this.watchers.map((watcher: ChainWatcher): Promise<void> => watcher.stop())
    );
    this.isListening = false;
    console.log("[blockchain] All chain listeners stopped.");
  }

  private async dispatchEvent(event: WalletTransferEvent): Promise<void> {
    const dedupeKey: string = [
      event.chainKey,
      event.hash,
      event.transferType,
      event.tokenAddress ?? "native",
      event.from,
      event.to,
      event.rawValue.toString(),
      event.direction,
    ].join(":");

    if (this.processedTxKeys.has(dedupeKey)) {
      return;
    }
    this.processedTxKeys.add(dedupeKey);
    this.pruneProcessedKeys();

    console.log(
      `[blockchain:${event.chainKey}] ${event.direction.toUpperCase()} ${event.formattedValue} ${event.symbol} | ${shortenAddress(event.watchedAddress)} | ${event.hash}`
    );

    for (const handler of this.handlers) {
      try {
        await handler(event);
      } catch (error: unknown) {
        const message: string =
          error instanceof Error ? error.message : String(error);
        console.error(`[blockchain] Transfer handler error: ${message}`);
      }
    }
  }

  private pruneProcessedKeys(): void {
    if (this.processedTxKeys.size <= 5000) {
      return;
    }
    const keys: string[] = Array.from(this.processedTxKeys);
    const excess: number = keys.length - 2500;
    for (let i = 0; i < excess; i += 1) {
      this.processedTxKeys.delete(keys[i]);
    }
  }
}
