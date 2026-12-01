# Ballast v3 — BNB Chain + Solana launch design

Status: **design / pre-implementation (Step 1).** No code yet. This doc is the technical
plan to make BNB Chain (PancakeSwap Infinity) and Solana (Meteora DBC) launches live.
It supersedes the high-level `docs/BALLAST_V3_BNB_SOLANA_PLAN_2026-12-01.md` with the
interface-level detail needed before writing contracts.

**All new contracts and configs ship labelled `beta` and are explicitly NOT audited.**
An independent audit is planned before either chain is scaled. Nothing in this doc is a
promise about how any token will perform.

Two items are still **unverified** (flagged inline and listed in §8) and must be closed
before the corresponding code is written.

---

## 0. Shared principles (both chains)

These carry over from gen-5 (Elysium) unchanged and are the acceptance bar:

1. **100% of supply seeds the pool. No creator allocation, presale, or team bag.**
2. **Launch liquidity is locked forever** — on BNB in a locker with no withdraw path; on
   Solana as permanently-locked DAMM v2 LP. We say **"permanently locked"**, never
   "burned", unless tokens are literally sent to a burn address.
3. **Creator picks the swap fee once, 1–10%, immutable after launch.** No owner/privileged
   function can change any pool's fee.
4. **Fee split mirrors gen-5:** the fee is skimmed on the **quote leg only**, then split
   `creator / buyback & burn / rewards` (summing to 100%) on the creator side, with a
   fixed **protocol share** carved off the top.
5. **Protocol share → $BALLAST buyback & burn.** On BNB it accrues to a **BSC Safe**; on
   Solana to a **Squads multisig**. Both are used for $BALLAST buyback & burn once the
   bridge is live. The UI note is **identical to the Elysium wording**:
   > Liquidity is locked forever at graduation. On {chain}, the protocol share accrues
   > to the Ballast Safe and is used for $BALLAST buyback & burn once the bridge is live.
6. **Banned copy still applies** (CLAUDE.md rule 1): never "floor / guaranteed / protected
   / secured / safe[-funds] / yield / insured / returns" in relation to ballast. ("BSC
   Safe" = the Safe{Wallet} multisig product name — allowed.)
7. Trading happens on **ballasted.fun** via each chain's own router/SDK. We do **not**
   assume PancakeSwap's or any third-party UI will route our hook pools.

---

# Part A — BNB Chain: port the Ballast hook to PancakeSwap Infinity (CL)

This is a **port of `BallastHookV5`**, not a copy. The economics are identical to Elysium
(creator-picked 1–10% immutable fee, 80/20 hook split, `FeeRouter` 3-bucket, protocol
vault → Safe); only the AMM plumbing changes. Our current hook is a **Uniswap-v4** hook;
Infinity is PancakeSwap's v4-derived AMM with a different hook/manager/vault model.

New code lives in `contracts/bnb/` (contracts) and `web/lib/chains` + a BNB adapter
(frontend). Nothing in `contracts/src` (gen 1–4) or `contracts/src/elysium` (gen 5) is
touched.

## A.1 Architecture diff: Uniswap v4 (our hook) → PancakeSwap Infinity CL

| Concern | Our `BallastHookV5` (Uniswap v4) | PancakeSwap Infinity CL | What changes |
|---|---|---|---|
| Hook permissions | Encoded in the **hook address bits**; `getHookPermissions()` returns a `Hooks.Permissions` struct; address is CREATE2-mined to match | `getHooksRegistrationBitmap()` returns a `uint16`; packed into `PoolKey.parameters` at init; **hook can live at any address** (no salt mining) | Replace permission-struct + address mining with a bitmap getter |
| Pool identity | `PoolKey{currency0,currency1,fee,tickSpacing,hooks}` | `PoolKey{currency0,currency1,hooks,poolManager,fee,parameters}` — extra `poolManager` field; `parameters` packs the hook bitmap + `tickSpacing` | New `PoolKey` shape; build `parameters` via `CLPoolParametersHelper` |
| Fund custody | **Singleton `PoolManager`** holds tokens AND runs AMM math | **`Vault`** holds all tokens; **`CLPoolManager`** runs only CL math and registers with the Vault | Settle/take against the **Vault**, not the manager |
| Lock entry | `poolManager.unlock(data)` → `unlockCallback` | `vault.lock(data)` → `lockCallback` | Rename + retarget the unlock/settle dance to the Vault |
| Settlement | `take` / `settle` / `sync` / `mint`/`burn` (ERC-6909) on the PoolManager | Same primitives on the **Vault**: `take` / `settle` / `sync` / `mint` / `burn` / `accountAppBalanceDelta` | Same pattern, different target contract |
| Callback params | `IPoolManager.SwapParams` / `ModifyLiquidityParams` | `ICLPoolManager.SwapParams` / `ICLPoolManager.ModifyLiquidityParams` (field-identical) | Namespace change only |
| LP fee | `PoolKey.fee` (static) or dynamic flag | `PoolKey.fee` static, or `DYNAMIC_FEE_FLAG = 0x800000`; `beforeSwap` may return a per-swap `uint24` override with `OVERRIDE_FEE_FLAG = 0x400000` | We keep **our fee OUT of the LP fee** — see A.4 |
| Protocol fee | Our own `protocolFeeBps` skim inside the hook → `ProtocolFeeVault` | **PancakeSwap's** `ProtocolFees` (≤0.4%, set by their `ProtocolFeeController`) is separate and on top | Our "protocol share" is NOT PancakeSwap's protocol fee — see A.4 |

Sources: ICLHooks + registration bitmap
<https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLHooks.sol>;
PoolKey <https://github.com/pancakeswap/infinity-core/blob/main/src/types/PoolKey.sol>;
Infinity vs Uniswap v4
<https://developer.pancake.xyz/contracts/infinity/faq/pancakeswap-infinity-vs-uniswap-v4>.

## A.2 Hook registration bitmap

Infinity hooks return `getHooksRegistrationBitmap() returns (uint16)`. Bit offsets
(`ICLHooks.sol`):

| Bit | Callback |
|----|----------|
| 0 | beforeInitialize |
| 1 | afterInitialize |
| 2 | beforeAddLiquidity |
| 3 | afterAddLiquidity |
| 4 | beforeRemoveLiquidity |
| 5 | afterRemoveLiquidity |
| 6 | beforeSwap |
| 7 | afterSwap |
| 8 | beforeDonate |
| 9 | afterDonate |
| 10 | beforeSwapReturnsDelta |
| 11 | afterSwapReturnsDelta |
| 12 | afterAddLiquidity**ReturnsDelta** (in-source constant misspelled `..._LIQUIDIY_...`) |
| 13 | afterRemoveLiquidity**ReturnsDelta** (same misspelling) |

**`BallastHookBnb` sets exactly these bits** (mirrors `BallastHookV5`'s permission set,
minus the limit-order engine, which we do **not** port in v3 — see A.6):

- `afterInitialize` (bit 1) — seed per-pool state at init
- `beforeSwap` (bit 6) + `beforeSwapReturnsDelta` (bit 10)
- `afterSwap` (bit 7) + `afterSwapReturnsDelta` (bit 11)
- `beforeRemoveLiquidity` (bit 4) — revert if the locker tries to remove

→ bitmap = bits {1,4,6,7,10,11}. A **test asserts the bitmap exactly equals the set of
implemented callbacks** (security item S3).

> **Note on the misspelled constants** — if we ever add `afterAddLiquidityReturnsDelta`,
> match the in-source name `HOOKS_AFTER_ADD_LIQUIDIY_RETURNS_DELTA_OFFSET` exactly or it
> won't compile.

Source: <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLHooks.sol>,
<https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/libraries/CLPoolParametersHelper.sol>.

## A.3 ICLHooks callback signatures (the ones we implement)

```solidity
function afterInitialize(address sender, PoolKey calldata key, uint160 sqrtPriceX96, int24 tick)
    external returns (bytes4);

function beforeSwap(address sender, PoolKey calldata key, ICLPoolManager.SwapParams calldata params, bytes calldata hookData)
    external returns (bytes4, BeforeSwapDelta, uint24);

function afterSwap(address sender, PoolKey calldata key, ICLPoolManager.SwapParams calldata params, BalanceDelta delta, bytes calldata hookData)
    external returns (bytes4, int128);

function beforeRemoveLiquidity(address sender, PoolKey calldata key, ICLPoolManager.ModifyLiquidityParams calldata params, bytes calldata hookData)
    external returns (bytes4);
```

`SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }` and
`ModifyLiquidityParams { int24 tickLower; int24 tickUpper; int256 liquidityDelta; bytes32 salt; }`
are field-identical to Uniswap v4, so **our quote-leg skim logic ports almost verbatim** —
only the struct namespace (`ICLPoolManager.*`) and the settle target (Vault) change. The
`beforeSwap` return triple `(selector, BeforeSwapDelta, lpFeeOverride)` matches v4; the
`afterSwap` return `(selector, int128)` matches v4.

Source: <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLHooks.sol>.

## A.4 Fee mapping — THE key porting decision

Our creator fee is **not** the Infinity LP fee and **not** PancakeSwap's protocol fee. We
skim it inside the hook exactly as `BallastHookV5` does today:

- **`PoolKey.fee` is a static `0`** (no PancakeSwap LP fee to the locked position). The pool
  is a static-fee pool, so its fee is part of the immutable pool id — nobody can change it.
- The hook takes the creator fee **on the quote leg only** via the return-delta bits:
  - quote is the **specified** currency → `beforeSwap` returns a `BeforeSwapDelta` on the
    specified currency;
  - quote is the **unspecified** currency → `afterSwap` returns an `int128` on the
    unspecified currency.
  This is a line-for-line port of `BallastHookV5._specified()` + the four-case buy/sell
  logic. Sell-exact-out stays rejected (`SellExactOutNotSupported`).
- The skimmed quote is pulled into the hook via **`Vault.mint(...)` (ERC-6909 claims)**, not
  `take`, so the **first swap on a one-sided pool doesn't revert** when the Vault holds no
  quote yet — the identical reason gen-5 uses `mint`. Redeemed to ERC-20 at `claim()` time
  inside a `vault.lock`.
- **Split:** hook-level immutable **80 / 20** (`creatorCut` / `protocolCut`). The 20%
  protocol share → `BallastProtocolVaultBnb` (ownerless, single immutable destination = the
  **BSC Safe**). The 80% → the token's `FeeRouterBnb`, which splits
  `creator / buyback & burn / rewards` (summing to 100%), identical to `FeeRouterV5`.
- **PancakeSwap's own protocol fee** (`ProtocolFees`, max `4000` pips = **0.4%**, set only
  by their `ProtocolFeeController`) is **separate and governed by PancakeSwap**, not us. If
  they ever enable it on our pool it is taken first, ≤0.4%, out of our control. We note this
  in the UI fee breakdown as "PancakeSwap may apply up to 0.4% protocol fee" and nothing
  more. We do **not** rely on it and cannot set it.

Why not use the dynamic-fee override to collect our fee? Because the LP-fee override routes
value to the **LPs** (here, the permanently-locked seeder position), not to the hook/creator.
The skim-via-delta path is the only one that routes the fee to our `FeeRouter`. This is why
we keep `PoolKey.fee = 0` and skim in the hook.

Sources: LPFeeLibrary <https://github.com/pancakeswap/infinity-core/blob/main/src/libraries/LPFeeLibrary.sol>;
ProtocolFeeLibrary <https://github.com/pancakeswap/infinity-core/blob/main/src/libraries/ProtocolFeeLibrary.sol>;
ProtocolFees <https://github.com/pancakeswap/infinity-core/blob/main/src/ProtocolFees.sol>.

## A.5 Settlement — Vault lock flow

Infinity's flash-accounting lives on the **Vault**, not the manager:

```solidity
vault.lock(data);                 // entry; Vault calls back lockCallback(data) on msg.sender
// inside lockCallback:
clPoolManager.swap(key, params, hookData);        // records deltas via accountAppBalanceDelta
vault.sync(currency); /* transfer in */ vault.settle();   // pay what we owe
vault.take(currency, to, amount);                 // pull what we're owed
// all currency deltas must net to zero or it reverts CurrencyNotSettled
```

Our `FeeRouterBnb.route()` and the hook's `claim()` do their internal swaps by calling
`clPoolManager.swap(...)` **inside a `vault.lock`** with manual `sqrtPriceLimitX96` slippage
bounds — a direct port of `FeeRouterV5`'s `poolManager.swap` pattern (which already bypasses
any external router). The Robinhood `minHopPriceX36` UniversalRouter fork is **irrelevant
here** — it only ever mattered for the gen-4 external-router leg.

Sources: IVault <https://github.com/pancakeswap/infinity-core/blob/main/src/interfaces/IVault.sol>;
ICLPoolManager <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLPoolManager.sol>.

## A.6 Every function that changes (gen-5 → BNB port)

| Unit | Function | Change |
|---|---|---|
| Hook | `getHookPermissions()` | → **`getHooksRegistrationBitmap() returns (uint16)`** (bits {1,4,6,7,10,11}) |
| Hook | `afterInitialize` | Keep; drop the limit-order fill-cursor seeding (no limit orders in v3) |
| Hook | `beforeSwap` / `afterSwap` | Keep skim logic; swap `IPoolManager.*`→`ICLPoolManager.*`; settle target → Vault |
| Hook | `_feeOn` / `_distribute` | Unchanged economics; `poolManager.mint`→`vault.mint` |
| Hook | `beforeRemoveLiquidity` | Keep `SeederLiquidityLocked` revert when `sender == locker` |
| Hook | `initPool(key, feeBps)` | Keep: writes `poolFeeBps[id]` **once**, seeder-only, `AlreadySet` on 2nd call, range 100–1000 bps |
| Hook | limit-order engine (`place/cancel/withdraw/poke`, `_fillCrossed`) | **Removed in v3** — not ported (reduces attack surface; can be a later phase) |
| Seeder | `seed(...)` | Build Infinity `PoolKey` (incl. `poolManager`, `parameters`); add liquidity via `CLPositionManager`/`vault.lock` + `clPoolManager.modifyLiquidity` instead of v4 modifyLiquidity; still single-sided, full supply, no removal path |
| Factory | `BallastFactoryBnb.launch(...)` | Same signature family as `BallastFactoryV5.launch` (name, symbol, `swapFeeBps`, metadataURI, quoteAsset=WBNB, creator/buyback/rewards bps); deploys `FeeRouterBnb` + `BallastToken`; `graduate()` seeds the pool |
| FeeRouter | `route()` | Unchanged 3-bucket math; internal swap → `vault.lock`+`clPoolManager.swap` |
| ProtocolVault | — | `BallastProtocolVaultBnb` with immutable `destination = BSC Safe` |

## A.7 Liquidity lock

Single-sided, 100% of supply, one wide CL range (port `RANGE_TICKS`; recompute for the
Infinity `tickSpacing` we choose). Held by the **locker/seeder with no removal path**.
Lock enforced two ways, both tested:
1. Structural — the locker never calls `modifyLiquidity` with a negative `liquidityDelta`.
2. Hook-enforced — `beforeRemoveLiquidity` reverts `SeederLiquidityLocked` if the caller is
   the locker.

## A.8 Fee immutability

`poolFeeBps[id]` is written **once** by the seeder's `initPool`, range-checked 1–10%,
reverts `AlreadySet` on any second call, and **has no setter anywhere**. `PoolKey.fee = 0`
static is part of the immutable pool id. No owner function on the hook, factory, router, or
vault can change a live pool's fee. (Tested: S6.)

## A.9 Security checklist — each item ships with a test

| # | Property | Test (Foundry, BSC-mainnet-fork) |
|---|---|---|
| S1 | Hook callbacks callable **only** by the CLPoolManager/Vault | For each callback, call from a random EOA/contract → expect revert `NotPoolManager`/`NotVault` |
| S2 | No state shared incorrectly across pools | Launch 2 pools, different fees/creators; swap on A; assert B's `poolFeeBps`, owed ledgers, and deltas are untouched; fuzz pool ids for collisions |
| S3 | Bitmap matches implemented callbacks exactly | Assert `getHooksRegistrationBitmap()` == bits for exactly the implemented set; assert no extra bit; assert a non-implemented callback reverts if ever invoked |
| S4 | No revert path traps liquidity or blocks swaps | Fuzz swap sizes incl. 1 wei and near-reserve; first-swap-on-empty-pool (the `mint` path); assert swaps succeed and the locker can never be made to revert a legitimate swap |
| S5 | Delta handling can't shift cost onto users | Invariant: hook's net `BalanceDelta` to the user == exactly the declared fee on the quote leg; fuzz exact-in/exact-out both directions; assert user never pays more than quoted + fee |
| S6 | Fee immutable after launch; no privileged setter | Attempt `initPool` twice → `AlreadySet`; grep/stateful check that no path writes `poolFeeBps`; assert no owner can change `PoolKey.fee` |
| S7 | Liquidity can never leave the locker (invariant) | Invariant test: across random swap/mint sequences, locker LP balance is non-decreasing and `beforeRemoveLiquidity` from the locker always reverts |
| S8 | Split buckets always sum to 100% (invariant + fuzz) | Fuzz `creator/buyback/rewards` bps; assert sum==10000 enforced at launch and `route()` distributes the full amount (remainder-safe), no dust stuck |
| S9 | No upgradeability / no privileged fee setter | Assert hook/router/vault have no proxy, no `onlyOwner` fee or destination setter; `ProtocolVault.destination` immutable |

Fuzz + invariant targets specifically: the fee (S5/S6), the split (S8), and liquidity
never leaving the locker (S7).

## A.10 BSC addresses (from PancakeSwap official docs)

**BSC Mainnet (56)** — `cast chain-id` must read **56** (Rizky-signed only):

| Contract | Address |
|---|---|
| Vault | `0x238a358808379702088667322f80aC48bAd5e6c4` |
| CLPoolManager | `0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b` |
| CLPositionManager | `0x55f4c8abA71A1e923edC303eb4fEfF14608cC226` |
| CLQuoter | `0xd0737C9762912dD34c3271197E362Aa736Df0926` |
| UniversalRouter | `0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB` |

**BSC Testnet (97)** — where we deploy + E2E test:

| Contract | Address |
|---|---|
| Vault | `0x2CdB3EC82EE13d341Dc6E73637BE0Eab79cb79dD` |
| CLPoolManager | `0x36A12c70c9Cf64f24E89ee132BF93Df2DCD199d4` |
| CLPositionManager | `0x77DedB52EC6260daC4011313DBEE09616d30d122` |
| CLQuoter | `0x5d544D0ad627a72d7Fb53c22D8888663FC5d5B0d` |
| UniversalRouter | `0x87FD5305E6a40F378da124864B2D479c2028BD86` |

Source: <https://developer.pancake.xyz/contracts/infinity/resources/addresses>.
**UNVERIFIED (close before coding, §8):** `CLProtocolFeeController` and `CLPoolManagerOwner`
on both chains are **not** on the official addresses page — confirm on-chain
(`CLPoolManager.protocolFeeController()`) or via an official page before relying on them.

Repos to vendor as git submodules under `contracts/lib/`:
infinity-core <https://github.com/pancakeswap/infinity-core>,
infinity-periphery <https://github.com/pancakeswap/infinity-periphery>,
infinity-universal-router <https://github.com/pancakeswap/infinity-universal-router>,
hooks template <https://github.com/pancakeswap/infinity-hooks-template>.
**UNVERIFIED:** npm package names `@pancakeswap/infinity-*` are not confirmed published —
cite the GitHub repos; verify each repo's `package.json` before any npm import.

---

# Part B — Solana: Meteora Dynamic Bonding Curve (DBC)

**No custom Solana program.** We use Meteora's audited DBC program + the
`@meteora-ag/dynamic-bonding-curve-sdk`. Ballast is a **launchpad partner**: we create
config keys; every launch inherits a config.

Program ID (same on **mainnet-beta and devnet**): `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`.
Source: <https://github.com/MeteoraAg/dynamic-bonding-curve-sdk/blob/main/packages/dynamic-bonding-curve/README.md>.

## B.1 Model (and a copy correction)

A token launches on a **virtual bonding curve** quoted in SOL. When the curve's quote
reserve reaches `migrationQuoteThreshold`, the token **graduates** and Meteora's migrator
moves liquidity into a **DAMM v2** pool. **Copy must say** launches "start on a bonding curve
and graduate to a Meteora DAMM v2 pool" — not "go straight into a pool".

Source: <https://docs.meteora.ag/core-products/dbc/migration-and-liquidity>.

## B.2 Proposed config set

**10 configs, one per integer fee 1%–10%** (creator picks a fee → we route to the matching
config). Each config:

| Field (snake_case on-chain / camelCase studio) | Value | Notes / source |
|---|---|---|
| `baseFee.cliffFeeNumerator` (fee) | 1%–10% → `100`–`1000` bps → numerator `10_000_000`–`100_000_000` (denom `1e9`) | Fixed fee: `startingFeeBps == endingFeeBps`. Band allows 0.25%–99%. [SDK ref] |
| `collect_fee_mode` / `collectFeeMode` | **0 (QuoteToken)** | All partner fees accrue in **SOL** — cleanest for a disclosure product |
| `migration_option` / `migrationOption` | **1 (DAMM v2)** | DAMM v1 deprecated/rejected for new configs |
| `migration_quote_threshold` | **10 SOL** (recommended) | Meteora studio example + keeper-supported value for wSOL; see reasoning below |
| `partnerPermanentLockedLiquidityPercentage` | **chosen so partner+creator permanent = 100** | Lock **100%** of migrated LP forever |
| `creatorPermanentLockedLiquidityPercentage` | (partner+creator = 100; unlocked/vesting = 0) | Minimum-lock rule: ≥10% must stay locked; 100% permanent is allowed |
| `creator_trading_fee_percentage` | **Rizky decision** (e.g. 50) | Creator's share of the **non-protocol** fee; remainder → partner |
| `feeClaimer` | **Squads multisig** (Rizky address) | Partner fee authority |
| `leftoverReceiver` | **Squads multisig** | Leftover base tokens after migration |
| `quoteMint` | wSOL `So111...112`, `tokenQuoteDecimal = 9` | SDK ≥2.0.1 handles wSOL |
| `tokenType` | 0 (SPL) | Token-2022 also possible (must be DAMM v2) |
| `tokenBaseDecimal` | 6–9 (propose **9**, align with SOL) | Rizky confirm |
| `totalTokenSupply` | **1,000,000,000** (1B) | Mirrors our other chains |
| `sqrt_start_price` + curve points | from the chosen curve shape | Tune in studio before devnet |

**`migrationQuoteThreshold = 10 SOL` reasoning:** Meteora's own studio example uses 10 SOL,
and the auto-migration keeper supports standard thresholds for known quote mints (wSOL).
Staying at a commonly-used value keeps us inside keeper support rather than self-migrating.
Higher = deeper graduated pool but longer bonding phase. The "85 SOL"/"self-migrate" numbers
sometimes cited are **not** in official docs. **Confirm the keeper's current supported wSOL
thresholds before mainnet.**
Sources: <https://github.com/MeteoraAg/meteora-invent/blob/main/studio/config/dbc_config.jsonc>,
<https://docs.meteora.ag/core-products/dbc/launch-configurations>,
<https://docs.meteora.ag/developer-guides/dbc/program/accounts>.

## B.3 Fee math (worked example, for Rizky to approve the split)

Buy of **10 SOL**, fee **5%**, `collectFeeMode = 0` (SOL), `creator_trading_fee_percentage = 50`,
no referrer:

| Step | Amount |
|---|---|
| Total trading fee = 10 × 5% | **0.50 SOL** |
| Meteora protocol share = 20% **off the top** | **0.10 SOL** |
| Remaining "trading fee share" (80%) | 0.40 SOL |
| → Creator (50% of the 80%) | **0.20 SOL** |
| → Partner / Ballast (50% of the 80%) | **0.20 SOL** |

Order of operations: **total fee → 20% Meteora → split the remaining 80% partner/creator**.
With a referrer, Meteora's 0.10 becomes 0.08 Meteora + 0.02 referrer (carved *out of* the
20%, not added). If `creator_trading_fee_percentage = 0`: partner 0.40, creator 0.

**Mapping to our UI 3-bucket:** the **partner** share (0.20 SOL here) is Ballast's →
accrues to **Squads** → **$BALLAST buyback & burn** (the "protocol share" in our copy). The
**creator** share is the launcher's. Note Solana's economics are a **partner/creator** split,
not our EVM `creator/buyback/rewards` three buckets — the UI must present the Solana split in
Meteora's terms, not fake our EVM buckets (same discipline as the preview-card fix).
Source: <https://docs.meteora.ag/protocol/protocol-revenues>.

## B.4 SDK surface (frontend + scripts)

`@meteora-ag/dynamic-bonding-curve-sdk` (npm 2.x) — `DynamicBondingCurveClient(connection, 'confirmed')`:
- **Config (scripts, devnet):** `createConfig` / `createConfig2` — one per fee level.
- **Launch:** `createPool` (against our config) — or `createConfigAndPool`.
- **Trade:** `swap` (buy/sell by input/output mint + min-out).
- **Claims:** `claimPartnerTradingFee` (partner = `feeClaimer` = Squads),
  `claimCreatorTradingFee`.
- **Migration:** `migrateToDammV2`, `createLocker` (keeper usually handles graduation).

Sources: <https://docs.meteora.ag/developer-guides/dbc/typescript-sdk/reference>,
<https://github.com/MeteoraAg/dynamic-bonding-curve-sdk/blob/main/packages/dynamic-bonding-curve/docs.md>.
**Confirm exact SDK param names against the live TS types before wiring** (snake_case IDL vs
camelCase SDK differ).

---

# Part C — Both chains

## C.1 Frontend adapters (reuse the existing capability system)

The Create page is already one shared UI gated by `web/lib/create/capabilities.ts`
(`CreateChainInfo` + `CreateCapabilities`). v3 extends it, it does **not** re-architect:

- **BNB:** flip `launchable` on when the BNB factory env is set (it already gates on
  `cfg.addresses.factory`). Capability set like Elysium: `creatorFee: true`, treasury/
  stockPairs/feeRouterBuckets `false`. A `BallastFactoryBnb` launch runner mirrors
  `useLaunchRunnerV5` with the Infinity router. Pair = **WBNB**. Wallet = **wagmi** (chains
  56 / 97 already registrable in the registry).
- **Solana:** a non-EVM adapter. `launchable` driven by "DBC configs deployed + program id
  set". Capability: a **new** `dbcLaunch` flag (partner/creator split, not our 3-bucket) so
  the preview renders Meteora's split honestly (per §B.3), never the EVM buckets. Wallet =
  **Solana wallet adapter** (replace the `web/lib/solana/useSolanaWallet.tsx` coming-soon
  stub with a real adapter; add `@solana/wallet-adapter-*` + `@solana/web3.js` +
  `@meteora-ag/dynamic-bonding-curve-sdk` deps). Launch/buy/sell/claim via the SDK.

The preview-card discipline from the multichain fix applies: **every value comes from the
active chain's config**, keyed on `networkId`, never ETH/WBNB/SOL defaults borrowed from
another chain; "Set at launch" where no pre-launch price source exists.

## C.2 Wallets

- **BNB (56 / 97):** wagmi, same connectors as Robinhood/Elysium; add 56/97 to the registry
  with per-chain RPC proxy entries.
- **Solana:** `@solana/wallet-adapter-react` (Phantom/Solflare/Backpack). The create flow's
  signature-gate pattern (`ensureConfirmed`) gets a Solana equivalent.

## C.3 Indexing

- **BNB:** **Ponder** (same stack as our EVM chains). Index `BallastFactoryBnb` launch
  events + `FeeRouterBnb`. Start block = factory deploy.
- **Solana (Ponder can't):** a small worker (deployable on **Railway** next to Ponder)
  consuming DBC **Anchor events** — `EvtInitializePool` + `EvtInitializePoolWithTransferHook`
  (index **both**), `EvtClaimTradingFee`, `EvtClaimCreatorTradingFee` — via **Helius
  webhooks** on the program id `dbcij3...`, or polling. Meteora's migrated-pool Data APIs
  (`amm-v2.meteora.ag`) cover graduated pools; **no official DBC-phase REST list endpoint was
  found** — rely on events for the bonding phase.
  Sources: <https://docs.meteora.ag/developer-guides/dbc/program/events>, Helius webhooks
  (external — verify against Helius docs, not Meteora).

---

## D. Decisions Rizky must make (open questions)

1. **Solana route** — confirm Meteora DBC (recommended) over any alternative.
2. **BNB pair** — confirm **WBNB** (vs a stablecoin pair).
3. **Multisig addresses** — the **BSC Safe** and the **Squads** fee-claimer/leftover-receiver
   addresses (needed for the protocol vault + config keys).
4. **`creator_trading_fee_percentage`** on Solana — the partner/creator split (e.g. 50/50?).
   On BNB, confirm the **hook-level protocol share** (gen-5 uses 20%) — keep 20%?
5. **`migrationQuoteThreshold`** — accept 10 SOL or set another target raise.
6. **BNB tickSpacing** and curve/`sqrt_start_price` on Solana — opening-price shape.
7. **Testnet signing** — does the keystore `bsc-testnet-bot` exist, and does
   `~/.config/solana/ballast-devnet.json` exist? If not, we output the exact commands for
   Rizky to run (per the hard rules).
8. **Limit orders** — confirmed **out of scope** for v3 BNB (reduces audit surface)? 
9. **Audit** — timing/provider for the independent audit before scaling.

---

## E. Hard rules (recap — binding on implementation)

- Claude Code **never signs or broadcasts on mainnet**: BSC 56, Solana mainnet-beta, 4663,
  99901. Mainnet deploys are Rizky's, with `--account` + interactive password (BSC) or his
  own wallet (Solana). Those commands go in chat only, never in files.
- Testnet signing only if the testnet key exists AND the chain/cluster is asserted first
  (`cast chain-id` == 97; Solana cluster == devnet). Never print or move a password/keypair
  file.
- No changes to any deployed contract (gen 1–4, Elysium Gen 5).
- No private keys/seed phrases in code, logs, or chat — env vars **by name only**.
- New contracts labelled **beta**, never described as audited.
- No push to `main`. No `vercel --prod`.

---

## F. Consolidated sources

PancakeSwap Infinity:
- ICLHooks + bitmap: <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLHooks.sol>
- PoolKey + params helper: <https://github.com/pancakeswap/infinity-core/blob/main/src/types/PoolKey.sol>, <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/libraries/CLPoolParametersHelper.sol>
- Vault / CLPoolManager: <https://github.com/pancakeswap/infinity-core/blob/main/src/interfaces/IVault.sol>, <https://github.com/pancakeswap/infinity-core/blob/main/src/pool-cl/interfaces/ICLPoolManager.sol>
- Fees: <https://github.com/pancakeswap/infinity-core/blob/main/src/libraries/LPFeeLibrary.sol>, <https://github.com/pancakeswap/infinity-core/blob/main/src/libraries/ProtocolFeeLibrary.sol>, <https://github.com/pancakeswap/infinity-core/blob/main/src/ProtocolFees.sol>
- Addresses: <https://developer.pancake.xyz/contracts/infinity/resources/addresses>
- Hooks guide / v4 diff: <https://developer.pancake.xyz/contracts/infinity/guides/develop-a-hook>, <https://developer.pancake.xyz/contracts/infinity/faq/pancakeswap-infinity-vs-uniswap-v4>

Meteora DBC:
- Overview/migration: <https://docs.meteora.ag/core-products/dbc/migration-and-liquidity>, <https://docs.meteora.ag/core-products/dbc/launch-configurations>
- Instructions/accounts/events: <https://docs.meteora.ag/developer-guides/dbc/program/instructions>, <https://docs.meteora.ag/developer-guides/dbc/program/accounts>, <https://docs.meteora.ag/developer-guides/dbc/program/events>
- Protocol revenue (20%): <https://docs.meteora.ag/protocol/protocol-revenues>
- SDK: <https://docs.meteora.ag/developer-guides/dbc/typescript-sdk/reference>, <https://github.com/MeteoraAg/dynamic-bonding-curve-sdk>
- Studio config: <https://github.com/MeteoraAg/meteora-invent/blob/main/studio/config/dbc_config.jsonc>

---

## G. Unverified items to close before writing code

1. **PancakeSwap `CLProtocolFeeController` + `CLPoolManagerOwner`** addresses (both 56 and 97)
   — not on the official addresses page. Confirm via `CLPoolManager.protocolFeeController()`
   on BscScan or an official page. (Only needed if we ever interact with PancakeSwap's
   protocol fee; our design does not, so this may become moot.)
2. **npm package names** `@pancakeswap/infinity-core` / `-periphery` — not confirmed
   published. Vendor the GitHub repos as submodules; verify any npm name via the repo's
   `package.json`.
3. **Meteora SDK exact param names** (snake_case IDL vs camelCase SDK) — confirm against the
   live TS types before wiring `createConfig`.
4. **Keeper-supported `migrationQuoteThreshold`** for wSOL at mainnet time.
