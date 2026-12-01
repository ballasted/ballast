# Create-page feature parity across chains

The Create page is the **Robinhood (gen-4) page on every chain** — same shared UI —
with only a per-chain **adapter** that builds the contract call. Where a chain's
**deployed** contracts don't support a Robinhood feature, that section renders in the
same layout but **disabled**, labeled "Not on this chain yet". Nothing is faked and
no call the contract can't take is ever sent. **No contract is deployed, modified or
redeployed by this work** — the table below is the decision record.

Legend: ✅ supported by deployed contracts · ⚙️ supported, different shape · ⛔ needs a
new contract (disabled in UI) · 🚫 not possible on this chain's model (disabled).

| Robinhood (gen-4) feature | Capability flag | Elysium (99901, deployed FactoryV5/HookV5) | BNB Chain (56) | Solana |
|---|---|---|---|---|
| Stock/RWA pairs (AssetRegistry green assets) | `stockPairs` | 🚫 WHYPE-only, no AssetRegistry on Elysium | ⛔ needs Pancake-v4 hook + registry | ⛔ needs Meteora + registry |
| Treasury + backing-per-token (ProjectTreasury, BackingLens) | `treasuryBacking` | ⛔ gen-5 has no treasury contract | ⛔ needs new | ⛔ needs new |
| Chainlink-priced backing | `chainlinkPricing` | 🚫 no Chainlink feeds on Elysium | ⛔ needs new | 🚫 non-EVM oracle model |
| Fee-router split buckets | `feeRouterBuckets` | ⚙️ FeeRouterV5: creator / buyback / rewards (no treasury/parent-burn buckets) | ⛔ needs new | ⛔ needs new |
| Team split (CreatorSplitter) | `teamSplit` | ⛔ not deployed on Elysium | ⛔ needs new | ⛔ needs new |
| Parent-burn token family (FeeRouter v2) | `parentBurn` | ⛔ not deployed on Elysium | ⛔ needs new | ⛔ needs new |
| On-chain limit orders (HookV5 range orders) | `limitOrders` | ✅ BallastHookV5 deployed | ⛔ needs new | ⛔ needs new |
| Creator-picked swap fee (1–10%, fixed forever) | `creatorFee` | ✅ FactoryV5 requires it | ⛔ needs hook | ⛔ needs new |

## Per-chain capability vector (what the UI enables)

| flag | 4663 Robinhood | 99901 Elysium | 56 BNB | Solana |
|---|---|---|---|---|
| stockPairs | ✅ | ❌ | ❌ | ❌ |
| treasuryBacking | ✅ | ❌ | ❌ | ❌ |
| chainlinkPricing | ✅ | ❌ | ❌ | ❌ |
| feeRouterBuckets | ✅ (5 buckets) | ✅ (3 buckets) | ❌ | ❌ |
| teamSplit | ✅ | ❌ | ❌ | ❌ |
| parentBurn | ✅ (v2) | ❌ | ❌ | ❌ |
| limitOrders | ❌ | ✅ | ❌ | ❌ |
| creatorFee | ❌ (protocol-fixed 3%) | ✅ (1–10%) | ❌ | ❌ |
| **launch enabled** | ✅ | ✅ | ❌ (addresses empty → "Launching on BNB Chain soon") | ❌ (Meteora/program pending) |

## Contract-call adapter per chain

- **Robinhood (4663):** unchanged — `BallastFactory.launch(name, symbol, noticePeriod,
  metadataURI, quoteAssets[])` → optional treasury `approve` + `deposit` → `graduate(token)`,
  or the FeeRouter-factory path when the split isn't 100%-creator. Byte-identical; proven
  by the existing tests + an encoded-calldata snapshot test.
- **Elysium (99901):** `BallastFactoryV5.launch(name, symbol, swapFeeBps, metadataURI,
  quoteAsset=WHYPE, creatorBps, buybackBps, rewardsBps)` → `graduate(token)`. No treasury/
  deposit/notice. Creator fee 1–10% (the deployed hook requires a creator-set fee).
- **BNB (56):** same shared form; adapter targets the Ballast hook on PancakeSwap v4 —
  **addresses left empty in config**, so the Launch button is disabled with "Launching on
  BNB Chain soon" until Rizky fills them in after deployment. No call is built while empty.
- **Solana:** non-EVM; same shared form; Launch disabled until the Meteora integration +
  program addresses exist. No Solana program/Meteora code in this pass.

## Features that would need a NEW contract for full parity (flagged, NOT built here)

- Elysium: treasury/backing, stock pairs, Chainlink pricing, team split, parent-burn,
  5-bucket fee router. (Elysium ships creator-fee + 3-bucket router + limit orders today.)
- BNB: the entire Ballast stack on PancakeSwap v4 (hook, factory, fee router, …).
- Solana: a Meteora-based launch program + registry.

These are intentionally **disabled in the UI**, never faked. Building them is out of scope
for this pass (rule: do not deploy/modify/redeploy any contract).
