# Elysium indexing — what works now, and the Railway deploy

## What works WITHOUT any indexer (shipped in this PR)

Price, market cap (USD), and the pool-graduated state for Elysium are read **live
on-chain** — the pool's WHYPE spot price (PoolManager `slot0` via `extsload`) ×
HYPE/USD (CoinGecko `hyperliquid`, Pyth fallback). No indexer is required for these;
they are live on the preview today (verified: CLSM `0xF920…81023E` → ~$1.8K mcap).

**Still needs the indexer** (they degrade to "—" with an honest "unavailable" caption,
no broken layout): **24h change, 24h volume, candles/chart, holders**.

## The indexer already supports Elysium

The Ponder project at `indexer/` is **already fully wired for Elysium (99901)** —
chain, all V5 contracts (factory `0x24c9…4bEE`, hook `0x3F5b…12Cc`, pool manager,
protocol vault, seeder), schema, and handlers (`indexer/src/elysiumV5.ts`). It indexes
both 4663 and 99901 from one process. **No code change is needed to add Elysium** — it's
an operational deploy.

startBlock for Elysium: **3085053** (`ELYSIUM_START_BLOCK`, already the default).

## Railway deploy steps (Rizky)

1. New Railway service → **Root Directory: `indexer/`**.
2. Add a Postgres plugin (or use the existing Neon) and set the env vars below.
3. **Build command:** `npm install` · **Start command:** `npm run start`.
4. Deploy. Ponder serves its GraphQL/SQL over HTTP on the service's port.

### Env vars (by name — fill the values yourself; never commit them)

| Var | Value | Notes |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | Falls back to local PGlite if unset (not for prod) |
| `PONDER_RPC_URL_4663` | a Robinhood RPC (keyed) | gen-4 chain; falls back to `RH_RPC_URL_PAID` → public |
| `PONDER_START_BLOCK` | `17514129` | gen-4 factory start (default already set) |
| `PONDER_RPC_URL_99901` | `https://rpc.elysium.kinetiq.xyz` | Elysium RPC; backup `https://rpc.elyscan.live` |
| `ELYSIUM_START_BLOCK` | `3085053` | gen-5 start (default already set) |

(All are read in `indexer/ponder.config.ts`; see `indexer/README.md` for the full
operational doc.)

## One honest gap to close after the Railway deploy

The **frontend currently reads a different indexer** — the custom Neon indexer in
`web/lib/indexer/` (`useIndexed*` → `/api/indexer/read/*`), which is **gen-4 (4663)
only** (no `chainId` column). So deploying the Ponder service makes the data exist, but
the UI's indexer-gated Elysium fields (24h/volume/candles/holders) won't light up until
the frontend is pointed at the Ponder indexer for 99901 (or the Neon indexer is taught
chain 99901). That wiring is a **follow-up task**, tracked separately — it does not block
this PR, because price + market cap already come from on-chain.

Recommended follow-up: add `NEXT_PUBLIC_PONDER_URL` and have the `useIndexed*` hooks read
Ponder for 99901 (keep gen-4 on the current path), so one indexer URL serves both.
