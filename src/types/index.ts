/**
 * Shared domain types for the multi-chain EVM wallet tracker.
 */

export type TransferDirection = "incoming" | "outgoing";

export type TransferType = "native" | "erc20";

export type ChainKey = "ethereum" | "bsc" | "arbitrum" | "base";

export interface ChainMeta {
  readonly key: ChainKey;
  readonly chainId: number;
  readonly name: string;
  readonly emoji: string;
  readonly nativeSymbol: string;
  readonly explorerTxUrl: string;
  readonly explorerAddressUrl: string;
}

export interface ChainRpcConfig {
  readonly key: ChainKey;
  readonly rpcUrl: string;
}

export interface AppConfig {
  readonly telegramBotToken: string;
  readonly telegramChatId: string;
  readonly rpcEndpoints: readonly ChainRpcConfig[];
  readonly watchAddresses: readonly string[];
}

export interface TokenMeta {
  readonly address: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly name: string;
}

export interface WalletTransferEvent {
  readonly hash: string;
  readonly blockNumber: number;
  readonly timestamp: number;
  readonly chainKey: ChainKey;
  readonly chainId: number;
  readonly chainName: string;
  readonly chainEmoji: string;
  readonly direction: TransferDirection;
  readonly transferType: TransferType;
  readonly from: string;
  readonly to: string;
  readonly watchedAddress: string;
  readonly rawValue: bigint;
  readonly formattedValue: string;
  readonly symbol: string;
  readonly tokenAddress: string | null;
  readonly explorerTxUrl: string;
  readonly explorerAddressUrl: string;
}

export interface ChainRuntimeStatus {
  readonly key: ChainKey;
  readonly name: string;
  readonly emoji: string;
  readonly chainId: number;
  readonly nativeSymbol: string;
  readonly lastProcessedBlock: number;
  readonly isRunning: boolean;
  readonly error: string | null;
}

export type TransferEventHandler = (
  event: WalletTransferEvent
) => void | Promise<void>;
