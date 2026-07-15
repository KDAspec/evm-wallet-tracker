# EVM On-Chain Wallet Tracker

A production-ready **Node.js / TypeScript** bot that monitors Ethereum, BNB Smart Chain, and Arbitrum wallets in real time and delivers richly formatted alerts to Telegram via [grammY](https://grammy.dev/).

Built for reliability: strict typing, modular services, RPC retries, Telegram rate-limit handling, and clean graceful shutdown.

---

## Features

| Capability | Detail |
|---|---|
| **Multi-chain EVM** | Works with any JSON-RPC endpoint — Ethereum, BSC, Arbitrum, and other EVM chains |
| **Native transfers** | Detects ETH / BNB (and chain-native) value movements to or from watched wallets |
| **ERC-20 transfers** | Parses `Transfer` event logs, resolves token `symbol` / `decimals`, formats amounts correctly |
| **Telegram alerts** | HTML-formatted messages with explorer deep-links for tx and wallet |
| **Bot commands** | `/status`, `/list`, `/add`, `/remove`, `/help` |
| **Resilient I/O** | Retries for block fetches and Telegram API calls, including `retry_after` rate limits |

---

## Architecture

```
┌─────────────────┐     new blocks      ┌──────────────────────┐
│  JSON-RPC Node  │ ──────────────────► │  BlockchainService   │
│  (Ankr/Infura)  │                     │  · native tx scan    │
└─────────────────┘                     │  · ERC-20 log scan   │
                                        └──────────┬───────────┘
                                                   │ WalletTransferEvent
                                                   ▼
                                        ┌──────────────────────┐
                                        │   TelegramService    │
                                        │  · grammY Bot API    │
                                        │  · /status /list …   │
                                        └──────────┬───────────┘
                                                   │
                                                   ▼
                                        ┌──────────────────────┐
                                        │     Telegram Chat    │
                                        └──────────────────────┘
```

| Path | Responsibility |
|---|---|
| `src/config/` | Environment validation & chain metadata (explorers, native symbols) |
| `src/types/` | Shared interfaces (`WalletTransferEvent`, `AppConfig`, …) |
| `src/storage/` | In-memory watch-list store (runtime add/remove) |
| `src/services/blockchain.service.ts` | Block listener, transfer detection, token metadata cache |
| `src/services/telegram.service.ts` | Alerts, commands, Telegram retry / rate-limit logic |
| `src/index.ts` | Bootstrap, wiring, and signal-based shutdown |

---

## Quick Start

### 1. Prerequisites

- **Node.js** ≥ 18
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- Your Telegram **chat ID** (e.g. via [@userinfobot](https://t.me/userinfobot))
- An EVM **JSON-RPC URL** (Ankr, Infura, Alchemy, public RPC, etc.)

### 2. Install

```bash
git clone <your-repo-url> evm-wallet-tracker
cd evm-wallet-tracker
npm install
```

### 3. Configure

```bash
cp .env.example .env
```

Edit `.env`:

```env
TELEGRAM_BOT_TOKEN=your_bot_token_from_botfather
TELEGRAM_CHAT_ID=123456789
RPC_URL=https://rpc.ankr.com/eth
WATCH_ADDRESSES=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045
```

| Variable | Description |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot API token from BotFather |
| `TELEGRAM_CHAT_ID` | Numeric chat / group ID that receives alerts |
| `RPC_URL` | HTTPS JSON-RPC endpoint for the target chain |
| `WATCH_ADDRESSES` | Comma-separated wallets to monitor |

**Suggested RPC endpoints**

| Network | Example URL |
|---|---|
| Ethereum | `https://rpc.ankr.com/eth` |
| BNB Smart Chain | `https://rpc.ankr.com/bsc` |
| Arbitrum One | `https://rpc.ankr.com/arbitrum` |

### 4. Run

Development (TypeScript via `ts-node`):

```bash
npm run dev
```

Production build:

```bash
npm run build
npm start
```

On startup you should see:

```
═══════════════════════════════════════════
  EVM On-Chain Wallet Tracker
═══════════════════════════════════════════
[telegram] Bot @YourBot is online.
[blockchain] Connected to Ethereum (chainId=1)
[blockchain] Watching 1 address(es) from block …
[main] Tracker is live. Listening for wallet activity…
```

---

## Telegram Commands

| Command | Description |
|---|---|
| `/start` | Introduction |
| `/help` | Command list |
| `/status` | Chain, last processed block, uptime, watch count |
| `/list` | All tracked wallets with explorer links |
| `/add <address>` | Add a wallet to the live watch list |
| `/remove <address>` | Remove a wallet from the live watch list |

---

## Alert Example

When a watched wallet sends or receives funds, Telegram receives a message like:

```
⬇️ IN  ERC-20 Transfer

💰 1,250.5 USDC
⛓ Ethereum · Block 19876543

• From: 0xaaa…bbbb
• To: 0xd8dA…6045
• Wallet: 0xd8dA…6045
• Token: 0xA0b8…eB48
• Time: 2026-07-15T21:00:00.000Z

🔗 View Transaction
👛 View Wallet
```

---

## How Detection Works

1. **Block subscription** — `JsonRpcProvider` emits `block` events as the chain advances.
2. **Native scan** — Each block is fetched with full transactions; any tx with `value > 0` involving a watched address produces an alert.
3. **ERC-20 scan** — `Transfer(address,address,uint256)` logs are queried for the same block, filtered by watched `from` / `to` topics.
4. **Formatting** — Token contracts are queried for `symbol` and `decimals` (results are cached). Amounts use `formatUnits`.
5. **Notify** — Events are pushed to Telegram with explorer URLs derived from the detected `chainId`.

---

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Run with `ts-node` (hot iteration) |
| `npm run build` | Compile TypeScript → `dist/` |
| `npm start` | Run compiled `dist/index.js` |
| `npm run typecheck` | Strict type check without emit |

---

## Design Notes

- **Strict TypeScript** — `strict` mode, explicit return types, no `any`.
- **Separation of concerns** — Config, storage, blockchain, and Telegram live in isolated modules.
- **Deduplication** — Transfer events are keyed by tx hash + legs so retries do not spam Telegram.
- **Graceful shutdown** — `SIGINT` / `SIGTERM` stop the block listener and bot cleanly.

---

## Security

- Never commit a real `.env` (already listed in `.gitignore`).
- Prefer authenticated RPC providers for production traffic.
- Restrict who can message the bot if you deploy it in a public group (Telegram group privacy / admin filters).

---

## License

MIT — free to use, fork, and adapt for portfolio or production deployments.
