# One app, two chains — multichain build plan (ballasted.fun)

**Decision:** ONE frontend at `ballasted.fun` with a runtime **network selector** serving both
chains at once — NOT a separate Elysium app. Robinhood Chain (4663, gen-4) and Elysium (99901,
gen-5). Same launch flow; per-chain differences come only from the registry.

**Hard constraints (unchanged):** no secrets printed, no mainnet signing from the agent, never
"audited", "Gen 5 · beta" label on Elysium, and **the Robinhood experience must be byte-identical
with only the existing env vars set**.

---

## Status legend
✅ done · 🟡 partial / foundation landed · ⬜ not started

## Build status — updated (one-app refactor shipped on `feat/gen5-elysium`)
Steps **1–8 and 11 are DONE** and committed (5 commits from `367b8ea`→`a82464e`),
with `tsc` + 308 web tests + a full production `next build` green and the Robinhood
path unchanged. Steps **9 (indexer) and 10 (TG bot)** are code-complete (indexer
`ponder codegen` + `tsc` pass) and only need a DB/runtime to run. Step **12 (deploy)**
is human-owed (preview → promote; never `--prod` from the agent).
Also added at the user's request: **Solana + BNB Chain** appear in the network picker
as disabled "live today — still building" entries (display-only, each with its own
logo; not registered chains, selecting one is a no-op).

## What's landed (foundation)
- ✅ **Chain registry** — `web/lib/chains/registry.ts`: runtime map `chainId → ChainConfig`
  (chain def, generation, label, native/quote symbol, explorer, core addresses, **fee model**,
  **swap encoding**, **feature flags** `limitOrders/creatorFund/treasury/stockPairs`, indexer
  startBlock). `DEFAULT_CHAIN_ID = 4663`. Slugs for chain-scoped routes. Unit-tested.
- ✅ **Per-chain server RPC** — `getServerRpcUrl(id)` reads `RPC_UPSTREAM_URL_<id>` with the
  legacy `RPC_UPSTREAM_URL` kept as the 4663 fallback (prod keeps working). Wired into
  `serverChain.ts`. Env names added to `.env.example`.
- ✅ **Swap encoding verified** — Elysium's UR requires the `minHopPriceX36` fork field (standard
  v4 reverts on a 99901 fork). Registry marks BOTH chains `robinhood-fork`. (See the report.)
- 🟡 **Gen-5 surfaces already exist** from the earlier single-switch build and are reusable as-is:
  `SwapPanelV5`, `CreateFlowV5`, `TokenViewV5`, `LimitOrderPanel`, `useLaunchRunnerV5`,
  `useLimitOrders`, `elysiumQuote` (extsload), `tickMath`. They read fixed `ELYSIUM_DEFAULTS`
  constants, so they already work regardless of the *selected* chain.

The reason the rest is staged, not shipped blind: wiring the wallet/pages to follow a runtime
selection is an **all-or-nothing** change — a half-wired state (wallet on Elysium, reads still
4663) would break the RH experience. So it lands as one reviewed phase, below, in order.

---

## Steps left, in order

### 1. Runtime active-chain context ⬜
- `web/lib/chains/useActiveChain.ts` (client context + hook) + a server helper that reads the
  chain from the route/search param. Default `4663`. Persists the user's pick (localStorage) and
  stays in sync with the connected wallet's `chainId`.
- Expose `useChainConfig()` → `getChainConfig(activeId)`. New surfaces read THIS, never `isElysium`.

### 2. Network picker UI ⬜
- A `NetworkPicker` (chain icon + name + "Gen 5 · beta" badge on Elysium) in the app header
  (global) and at the top of the launch page. Changing it updates the context + prompts the wallet
  (step 3). Mirror the existing `.chip`/`.tab` design-system primitives; no prose.

### 3. Wallet: both chains + switch/add + fresh signature ⬜
- `web/lib/wagmi.ts`: register BOTH networks + per-chain transports (from the registry) instead of
  the single `activeNetwork`. (Do this ONLY together with steps 1–2 so reads follow the wallet.)
- On selecting Elysium: `switchChain`; if unknown, `wallet_addEthereumChain` with 99901 / HYPE /
  `rpc.elysium.kinetiq.xyz` / `elyscan.live`. Generalize `useNetworkGuard` (already partly done).
- If/when a sign-in message is used, request a FRESH signature scoped to the new chainId.

### 4. Chain-scoped reads (the core refactor) ⬜
- Make the **core launch/token/swap path** resolve `factory/hook/seeder/poolManager/UR/
  wrappedNative/chain/RPC/encoder/fee/features` from the registry by the SELECTED chain.
- Gen-4-only surfaces (treasury, basket, ramses, roundup, buyback, manatee, creator-fund) are
  gated by `features.*` (all false on Elysium) and keep reading the existing 4663 constants — they
  do NOT need per-chain conversion.
- Page-level choice of gen-4 vs gen-5 component switches from build-time `isElysium` to the
  runtime selected chain (and, on a token page, the token's OWN chain from the URL — step 5).

### 5. Chain-scoped routing ⬜
- Token URLs carry the chain: `/app/token/[chain]/[address]` (`robinhood|elysium`). Add the new
  segment, 301 the old `/app/token/[address]` to the default-chain URL. `chainIdFromSlug` exists.
- Discover/portfolio links include the chain slug.

### 6. Explore + portfolio: both chains ⬜
- Aggregate launches from both chains (reads fan out per chain via the registry), each row a
  **chain badge** + a **chain filter** control. Portfolio sums balances across both.

### 7. Launch flow parity ⬜
- One form, same steps. Registry drives the diffs: RH shows fixed 3% fee + WETH/stock pairs +
  Creator-Fund note; Elysium shows the **1–10% fee picker** with the **"fixed forever at launch"**
  warning + HYPE pair + **no treasury UI**. `CreateFlowV5` already encodes the Elysium side.

### 8. Swaps ⬜
- RH: current fork encoding (unchanged). Elysium: fork encoding via UR v2.2.0
  `0x1B341FDD55d56F8E08409A2C25DDFad93Eb03C1a` (VERIFIED required — see report). **Quote by
  on-chain-state simulation (extsload, `elysiumQuote.ts`)** because **no StateView/V4Quoter is
  deployed on 99901** (confirm in report). Default slippage **1%**, warn above **5%**.
- Limit-orders UI (place/cancel/withdraw/my orders) shown ONLY when `features.limitOrders`.
- Elysium protocol-share wording, EXACTLY: *"On Elysium, the protocol share accrues to the Ballast
  Safe (2-of-3) and is used for $BALLAST buyback & burn once the bridge is live."*

### 9. Indexer (Ponder) 🟡
- `indexer/ponder.config.ts` already registers both chains; gen-5 ABIs/handlers + `elysiumV5.ts`
  exist; schema stores `chainId` on every record; Elysium `startBlock` 3085053. Remaining: run it
  against a DB and confirm both chains index. **Hosting env names only:** `RPC_UPSTREAM_URL_4663`,
  `RPC_UPSTREAM_URL_99901`, `DATABASE_URL` (Postgres), `PONDER_*` as per Ponder host.

### 10. Telegram bot 🟡
- Elysium decode/poll (`decodeV5.ts`, `pollV5.ts`) + per-chain dispatch exist; posts labelled
  "Elysium · Gen 5 beta". Remaining: confirm labels on launches/buys/sweeps once live.

### 11. Tests + e2e (fix until green) ⬜
- Full existing web/contract suites (RH-unchanged proof) — green now.
- E2E on an **anvil fork of 4663**: launch, buy, sell.
- E2E on an **anvil fork of 99901**: launch, buy, sell, limit order place/cancel/withdraw.
  (`web/e2e/elysium/` + `playwright.elysium.config.ts` scaffolding exists; the bridge
  `wallet-bridge.mjs` is already chain-parameterized via `BRIDGE_CHAIN_ID`.)

### 12. Preview deploy (NEVER --prod) ⬜
- `vercel deploy` (preview) to the EXISTING `ballast` project → share the preview URL.
- **Env vars to add in Vercel (Preview + Production):**
  - `NEXT_PUBLIC_RPC_URL_99901` (optional; defaults to kinetiq)
  - `RPC_UPSTREAM_URL_99901` (server reads for Elysium)
  - keep `RPC_UPSTREAM_URL` (= 4663 server reads) and `NEXT_PUBLIC_REOWN_PROJECT_ID` as-is
  - gen-5 core addresses are baked into `ELYSIUM_DEFAULTS` — no address vars required
- **Promote ("ship"):** verify launch/buy/sell on both chains in the preview, then
  `vercel promote <preview-url>` (or "Promote to Production" in the dashboard). Never `--prod`
  from the agent.
