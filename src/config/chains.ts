import type { ChainKey, ChainMeta } from "../types";

export const CHAIN_DEFINITIONS: Readonly<Record<ChainKey, ChainMeta>> = {
  ethereum: {
    key: "ethereum",
    chainId: 1,
    name: "Ethereum",
    emoji: "🔹",
    nativeSymbol: "ETH",
    explorerTxUrl: "https://etherscan.io/tx/",
    explorerAddressUrl: "https://etherscan.io/address/",
  },
  bsc: {
    key: "bsc",
    chainId: 56,
    name: "BNB Chain",
    emoji: "🟡",
    nativeSymbol: "BNB",
    explorerTxUrl: "https://bscscan.com/tx/",
    explorerAddressUrl: "https://bscscan.com/address/",
  },
  arbitrum: {
    key: "arbitrum",
    chainId: 42161,
    name: "Arbitrum",
    emoji: "💙",
    nativeSymbol: "ETH",
    explorerTxUrl: "https://arbiscan.io/tx/",
    explorerAddressUrl: "https://arbiscan.io/address/",
  },
  base: {
    key: "base",
    chainId: 8453,
    name: "Base",
    emoji: "🔵",
    nativeSymbol: "ETH",
    explorerTxUrl: "https://basescan.org/tx/",
    explorerAddressUrl: "https://basescan.org/address/",
  },
};

export const ALL_CHAIN_KEYS: readonly ChainKey[] = [
  "ethereum",
  "bsc",
  "arbitrum",
  "base",
] as const;

export function getChainMeta(key: ChainKey): ChainMeta {
  return CHAIN_DEFINITIONS[key];
}

export function formatChainLabel(meta: ChainMeta): string {
  return `${meta.emoji} ${meta.name}`;
}
