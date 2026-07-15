import dotenv from "dotenv";
import { getAddress, isAddress } from "ethers";
import { ALL_CHAIN_KEYS } from "./chains";
import type { AppConfig, ChainKey, ChainRpcConfig } from "../types";

dotenv.config();

const RPC_ENV_KEYS: Readonly<Record<ChainKey, string>> = {
  ethereum: "ETH_RPC_URL",
  bsc: "BSC_RPC_URL",
  arbitrum: "ARBITRUM_RPC_URL",
  base: "BASE_RPC_URL",
};

function requireEnv(key: string): string {
  const value: string | undefined = process.env[key];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `Missing required environment variable: ${key}. Copy .env.example to .env and fill in the values.`
    );
  }
  return value.trim();
}

function parseRpcUrl(envKey: string, raw: string): string {
  const url: string = raw.trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    throw new Error(
      `${envKey} must start with http:// or https://, received: ${url}`
    );
  }
  return url;
}

function parseWatchAddresses(raw: string): readonly string[] {
  const parts: string[] = raw
    .split(",")
    .map((part: string): string => part.trim())
    .filter((part: string): boolean => part.length > 0);

  if (parts.length === 0) {
    throw new Error(
      "WATCH_ADDRESSES must contain at least one EVM wallet address."
    );
  }

  const normalized: string[] = [];
  const seen: Set<string> = new Set();

  for (const address of parts) {
    if (!isAddress(address)) {
      throw new Error(`Invalid EVM address in WATCH_ADDRESSES: ${address}`);
    }

    const checksummed: string = getAddress(address);
    const key: string = checksummed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push(checksummed);
  }

  return normalized;
}

function parseTelegramChatId(raw: string): string {
  const trimmed: string = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(
      `TELEGRAM_CHAT_ID must be a numeric chat id, received: ${raw}`
    );
  }
  return trimmed;
}

function parseRpcEndpoints(): readonly ChainRpcConfig[] {
  const endpoints: ChainRpcConfig[] = [];

  for (const chainKey of ALL_CHAIN_KEYS) {
    const envKey: string = RPC_ENV_KEYS[chainKey];
    const rpcUrl: string = parseRpcUrl(envKey, requireEnv(envKey));

    endpoints.push({
      key: chainKey,
      rpcUrl,
    });
  }

  if (endpoints.length === 0) {
    throw new Error("At least one RPC endpoint must be configured.");
  }

  return endpoints;
}

function loadConfig(): AppConfig {
  const telegramBotToken: string = requireEnv("TELEGRAM_BOT_TOKEN");
  const telegramChatId: string = parseTelegramChatId(
    requireEnv("TELEGRAM_CHAT_ID")
  );
  const rpcEndpoints: readonly ChainRpcConfig[] = parseRpcEndpoints();
  const watchAddresses: readonly string[] = parseWatchAddresses(
    requireEnv("WATCH_ADDRESSES")
  );

  return {
    telegramBotToken,
    telegramChatId,
    rpcEndpoints,
    watchAddresses,
  };
}

export const config: AppConfig = loadConfig();
