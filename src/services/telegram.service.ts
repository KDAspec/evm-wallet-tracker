import { Bot, GrammyError, HttpError } from "grammy";
import { isAddress, getAddress } from "ethers";
import type { BlockchainService } from "./blockchain.service";
import type { AddressStore } from "../storage/address.store";
import type { ChainRuntimeStatus, WalletTransferEvent } from "../types";

const TELEGRAM_MAX_RETRIES: number = 3;
const TELEGRAM_RETRY_BASE_MS: number = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve): void => {
    setTimeout(resolve, ms);
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAmount(value: string): string {
  const numeric: number = Number(value);
  if (!Number.isFinite(numeric)) {
    return value;
  }
  if (Math.abs(numeric) >= 1) {
    return numeric.toLocaleString("en-US", {
      maximumFractionDigits: 6,
    });
  }
  return numeric.toLocaleString("en-US", {
    maximumSignificantDigits: 8,
  });
}

function shorten(address: string): string {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function formatUptime(startedAt: number): string {
  if (startedAt === 0) {
    return "n/a";
  }
  const seconds: number = Math.floor((Date.now() - startedAt) / 1000);
  const hours: number = Math.floor(seconds / 3600);
  const minutes: number = Math.floor((seconds % 3600) / 60);
  const secs: number = seconds % 60;
  return `${hours}h ${minutes}m ${secs}s`;
}

function networkLabel(event: WalletTransferEvent): string {
  return `${event.chainEmoji} ${event.chainName}`;
}

export class TelegramService {
  private readonly bot: Bot;
  private readonly chatId: string;
  private readonly addressStore: AddressStore;
  private blockchain: BlockchainService | null;
  private isRunning: boolean;

  public constructor(
    botToken: string,
    chatId: string,
    addressStore: AddressStore
  ) {
    this.bot = new Bot(botToken);
    this.chatId = chatId;
    this.addressStore = addressStore;
    this.blockchain = null;
    this.isRunning = false;
    this.registerCommands();
  }

  public bindBlockchain(blockchain: BlockchainService): void {
    this.blockchain = blockchain;
  }

  public async start(): Promise<void> {
    if (this.isRunning) {
      return;
    }

    this.bot.catch((error): void => {
      const ctx = error.ctx;
      console.error(
        `[telegram] Error while handling update ${ctx.update.update_id}:`
      );
      const e = error.error;
      if (e instanceof GrammyError) {
        console.error(`[telegram] Grammy error: ${e.description}`);
      } else if (e instanceof HttpError) {
        console.error(`[telegram] HTTP error: ${String(e)}`);
      } else {
        console.error(`[telegram] Unknown error: ${String(e)}`);
      }
    });

    try {
      await this.bot.api.getMe();
      void this.bot.start({
        onStart: (info): void => {
          console.log(`[telegram] Bot @${info.username} is online.`);
        },
      });
      this.isRunning = true;

      await this.sendMessage(
        [
          "🟢 <b>EVM Multi-Chain Wallet Tracker</b> is online.",
          "",
          "Networks: 🔹 Ethereum · 🟡 BNB Chain · 💙 Arbitrum · 🔵 Base",
          `📡 Monitoring <b>${this.addressStore.size()}</b> address(es).`,
          "Commands: /status · /list · /help",
        ].join("\n")
      );
    } catch (error: unknown) {
      const message: string =
        error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to start Telegram bot: ${message}`);
    }
  }

  public async stop(): Promise<void> {
    if (!this.isRunning) {
      return;
    }
    await this.bot.stop();
    this.isRunning = false;
    console.log("[telegram] Bot stopped.");
  }

  public async notifyTransfer(event: WalletTransferEvent): Promise<void> {
    const message: string = this.formatTransferAlert(event);
    await this.sendMessage(message);
  }

  private registerCommands(): void {
    this.bot.command("start", async (ctx): Promise<void> => {
      await ctx.reply(
        [
          "👋 <b>EVM Multi-Chain Wallet Tracker</b>",
          "",
          "I watch configured wallets across Ethereum, BNB Chain, Arbitrum, and Base",
          "for native + ERC-20 transfers, then push live alerts here.",
          "",
          "Use /help for available commands.",
        ].join("\n"),
        { parse_mode: "HTML" }
      );
    });

    this.bot.command("help", async (ctx): Promise<void> => {
      await ctx.reply(
        [
          "📖 <b>Commands</b>",
          "",
          "/status — health per network + last blocks",
          "/list — wallets currently being tracked",
          "/add &lt;address&gt; — add a wallet at runtime",
          "/remove &lt;address&gt; — remove a tracked wallet",
          "/help — show this message",
        ].join("\n"),
        { parse_mode: "HTML" }
      );
    });

    this.bot.command("status", async (ctx): Promise<void> => {
      if (this.blockchain === null) {
        await ctx.reply("⚠️ Blockchain service is not bound yet.");
        return;
      }

      try {
        const statuses: readonly ChainRuntimeStatus[] =
          this.blockchain.getChainStatuses();
        const uptime: string = formatUptime(this.blockchain.getStartedAt());
        const overall: string = this.blockchain.isRunning()
          ? "🟢 running"
          : "🔴 stopped";

        const networkLines: string[] = statuses.map(
          (status: ChainRuntimeStatus): string => {
            const stateIcon: string = status.isRunning ? "✅" : "❌";
            const blockInfo: string = status.isRunning
              ? `block <code>${status.lastProcessedBlock}</code>`
              : escapeHtml(status.error ?? "offline");
            return `${stateIcon} ${status.emoji} <b>${escapeHtml(status.name)}</b> · ${blockInfo}`;
          }
        );

        await ctx.reply(
          [
            "📊 <b>Tracker Status</b>",
            "",
            `• Overall: <b>${overall}</b>`,
            `• Watched: <b>${this.addressStore.size()}</b>`,
            `• Uptime: <b>${uptime}</b>`,
            "",
            "<b>Networks</b>",
            ...networkLines,
          ].join("\n"),
          { parse_mode: "HTML" }
        );
      } catch (error: unknown) {
        const message: string =
          error instanceof Error ? error.message : String(error);
        await ctx.reply(`⚠️ Unable to read status: ${message}`);
      }
    });

    this.bot.command("list", async (ctx): Promise<void> => {
      const addresses: readonly string[] = this.addressStore.list();
      if (addresses.length === 0) {
        await ctx.reply("No wallets are currently being tracked.");
        return;
      }

      const explorerBase: string =
        this.blockchain !== null
          ? this.blockchain.getPrimaryExplorerAddressUrl()
          : "https://etherscan.io/address/";

      const lines: string[] = addresses.map(
        (address: string, index: number): string => {
          return `${index + 1}. <code>${escapeHtml(address)}</code>\n   <a href="${explorerBase}${address}">Explorer</a>`;
        }
      );

      await ctx.reply(
        ["👁 <b>Tracked Wallets</b>", "", ...lines].join("\n"),
        {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        }
      );
    });

    this.bot.command("add", async (ctx): Promise<void> => {
      const text: string = ctx.message?.text ?? "";
      const parts: string[] = text.trim().split(/\s+/);
      const addressArg: string | undefined = parts[1];

      if (addressArg === undefined) {
        await ctx.reply("Usage: /add 0xYourWalletAddress");
        return;
      }

      if (!isAddress(addressArg)) {
        await ctx.reply("❌ Invalid EVM address.");
        return;
      }

      try {
        const added: boolean = this.addressStore.add(addressArg);
        const checksummed: string = getAddress(addressArg);
        if (!added) {
          await ctx.reply(
            `ℹ️ Already tracking:\n<code>${escapeHtml(checksummed)}</code>`,
            { parse_mode: "HTML" }
          );
          return;
        }
        await ctx.reply(
          `✅ Now tracking across all networks:\n<code>${escapeHtml(checksummed)}</code>`,
          { parse_mode: "HTML" }
        );
      } catch (error: unknown) {
        const message: string =
          error instanceof Error ? error.message : String(error);
        await ctx.reply(`❌ ${message}`);
      }
    });

    this.bot.command("remove", async (ctx): Promise<void> => {
      const text: string = ctx.message?.text ?? "";
      const parts: string[] = text.trim().split(/\s+/);
      const addressArg: string | undefined = parts[1];

      if (addressArg === undefined) {
        await ctx.reply("Usage: /remove 0xYourWalletAddress");
        return;
      }

      if (!isAddress(addressArg)) {
        await ctx.reply("❌ Invalid EVM address.");
        return;
      }

      try {
        const removed: boolean = this.addressStore.remove(addressArg);
        const checksummed: string = getAddress(addressArg);
        if (!removed) {
          await ctx.reply(
            `ℹ️ Address was not in the watch list:\n<code>${escapeHtml(checksummed)}</code>`,
            { parse_mode: "HTML" }
          );
          return;
        }
        await ctx.reply(
          `🗑 Removed from watch list:\n<code>${escapeHtml(checksummed)}</code>`,
          { parse_mode: "HTML" }
        );
      } catch (error: unknown) {
        const message: string =
          error instanceof Error ? error.message : String(error);
        await ctx.reply(`❌ ${message}`);
      }
    });
  }

  private formatTransferAlert(event: WalletTransferEvent): string {
    const arrow: string = event.direction === "incoming" ? "⬇️ IN" : "⬆️ OUT";
    const typeLabel: string =
      event.transferType === "native" ? "Native Transfer" : "ERC-20 Transfer";
    const amount: string = formatAmount(event.formattedValue);
    const when: string = new Date(event.timestamp * 1000).toISOString();
    const chain: string = networkLabel(event);

    const tokenLine: string =
      event.tokenAddress !== null
        ? `\n• Token: <code>${escapeHtml(event.tokenAddress)}</code>`
        : "";

    return [
      `${arrow} <b>${escapeHtml(typeLabel)}</b>`,
      "",
      `${event.chainEmoji} <b>${escapeHtml(event.chainName)}</b>`,
      `💰 <b>${escapeHtml(amount)} ${escapeHtml(event.symbol)}</b>`,
      `📦 Block <code>${event.blockNumber}</code>`,
      "",
      `• From: <code>${escapeHtml(shorten(event.from))}</code>`,
      `• To: <code>${escapeHtml(shorten(event.to))}</code>`,
      `• Wallet: <code>${escapeHtml(shorten(event.watchedAddress))}</code>${tokenLine}`,
      `• Network: <b>${escapeHtml(chain)}</b>`,
      `• Time: <code>${escapeHtml(when)}</code>`,
      "",
      `🔗 <a href="${event.explorerTxUrl}">View on ${escapeHtml(event.chainName)}</a>`,
      `👛 <a href="${event.explorerAddressUrl}">View Wallet</a>`,
    ].join("\n");
  }

  private async sendMessage(text: string): Promise<void> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= TELEGRAM_MAX_RETRIES; attempt += 1) {
      try {
        await this.bot.api.sendMessage(this.chatId, text, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        });
        return;
      } catch (error: unknown) {
        lastError = error;

        if (error instanceof GrammyError) {
          const retryAfter: unknown = error.parameters?.retry_after;
          if (typeof retryAfter === "number" && retryAfter > 0) {
            console.warn(
              `[telegram] Rate limited. Waiting ${retryAfter}s before retry ${attempt}/${TELEGRAM_MAX_RETRIES}`
            );
            await sleep(retryAfter * 1000);
            continue;
          }
        }

        const delay: number = TELEGRAM_RETRY_BASE_MS * attempt;
        console.warn(
          `[telegram] Send failed (attempt ${attempt}/${TELEGRAM_MAX_RETRIES}): ${
            error instanceof Error ? error.message : String(error)
          }. Retrying in ${delay}ms`
        );
        await sleep(delay);
      }
    }

    const message: string =
      lastError instanceof Error ? lastError.message : String(lastError);
    console.error(`[telegram] Failed to deliver alert after retries: ${message}`);
  }
}
