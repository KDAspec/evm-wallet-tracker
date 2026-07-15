import { config } from "./config/environment";
import { AddressStore } from "./storage/address.store";
import { BlockchainService } from "./services/blockchain.service";
import { TelegramService } from "./services/telegram.service";

async function main(): Promise<void> {
  console.log("═══════════════════════════════════════════");
  console.log("  EVM Multi-Chain Wallet Tracker");
  console.log("  ETH · BSC · Arbitrum · Base");
  console.log("═══════════════════════════════════════════");

  const addressStore: AddressStore = new AddressStore(config.watchAddresses);
  const blockchain: BlockchainService = new BlockchainService(
    config.rpcEndpoints,
    addressStore
  );
  const telegram: TelegramService = new TelegramService(
    config.telegramBotToken,
    config.telegramChatId,
    addressStore
  );

  telegram.bindBlockchain(blockchain);
  blockchain.onTransfer(async (event): Promise<void> => {
    await telegram.notifyTransfer(event);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`\n[main] Received ${signal}. Shutting down gracefully…`);
    try {
      await blockchain.stop();
    } catch (error: unknown) {
      console.error(
        `[main] Blockchain stop error: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    try {
      await telegram.stop();
    } catch (error: unknown) {
      console.error(
        `[main] Telegram stop error: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    process.exit(0);
  };

  process.on("SIGINT", (): void => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", (): void => {
    void shutdown("SIGTERM");
  });

  try {
    await telegram.start();
    await blockchain.start();
    console.log(
      "[main] Multi-chain tracker is live. Listening on all active networks…"
    );
  } catch (error: unknown) {
    console.error(
      `[main] Fatal startup error: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    process.exit(1);
  }
}

void main();
