import type { Address } from "viem";
import { DEFAULT_CHAIN_ID, getChainConfig } from "./registry";
import {
  WETH_ADDRESS,
  UNIVERSAL_ROUTER_ADDRESS,
  POOL_MANAGER_ADDRESS,
  STATE_VIEW_ADDRESS,
  QUOTER_ADDRESS,
  HOOK_ADDRESSES,
  PERMIT2_ADDRESS,
} from "../contracts";

// ─────────────────────────────────────────────────────────────────────────────
// PER-CHAIN SWAP CONFIG — resolves everything the swap/quote path needs for a
// GIVEN chain id, so the one app can trade on either chain at runtime.
//
//   gen-4 (Robinhood, 4663): the existing build-time constants from lib/contracts
//     — returned verbatim so the Robinhood swap path is byte-identical. It is the
//     default chain, so useSwap() with no chainId behaves exactly as before.
//   gen-5 (Elysium, 99901): from the chain registry (ELYSIUM_DEFAULTS), which
//     carries the verified gen-5 core REGARDLESS of the build-time NEXT_PUBLIC_CHAIN
//     flag — that's what lets a 4663-default build still trade on Elysium.
//
// StateView / V4Quoter are gen-4 only; Elysium has neither deployed, so gen-5
// quotes from live pool state (extsload, lib/elysiumQuote) — `useElysiumQuote`.
// ─────────────────────────────────────────────────────────────────────────────

export type SwapChainConfig = {
  chainId: number;
  generation: 4 | 5;
  wrappedNative?: Address; // WETH / WHYPE — the native-wrap quote asset
  universalRouter?: Address;
  poolManager?: Address;
  stateView?: Address; // gen-4 only
  quoter?: Address; // gen-4 only
  /** Hooks a token's pool may live under, newest-first (gen-4 multi-hook union;
   *  gen-5 the single deployed hook). */
  hooks: Address[];
  permit2: Address;
  /** Quote from live pool state (extsload) instead of a V4Quoter — gen-5. */
  useElysiumQuote: boolean;
  isSwapConfigured: boolean;
};

export function swapConfigForChain(chainId: number = DEFAULT_CHAIN_ID): SwapChainConfig {
  const cfg = getChainConfig(chainId);

  if (cfg.generation === 4) {
    return {
      chainId: cfg.id,
      generation: 4,
      wrappedNative: WETH_ADDRESS,
      universalRouter: UNIVERSAL_ROUTER_ADDRESS,
      poolManager: POOL_MANAGER_ADDRESS,
      stateView: STATE_VIEW_ADDRESS,
      quoter: QUOTER_ADDRESS,
      hooks: HOOK_ADDRESSES,
      permit2: PERMIT2_ADDRESS,
      useElysiumQuote: false,
      isSwapConfigured: Boolean(
        HOOK_ADDRESSES[0] && WETH_ADDRESS && UNIVERSAL_ROUTER_ADDRESS && STATE_VIEW_ADDRESS,
      ),
    };
  }

  // gen-5 (Elysium) — registry-sourced, independent of the build flag.
  const a = cfg.addresses;
  return {
    chainId: cfg.id,
    generation: 5,
    wrappedNative: a.wrappedNative,
    universalRouter: a.universalRouter,
    poolManager: a.poolManager,
    stateView: undefined,
    quoter: undefined,
    hooks: a.hook ? [a.hook] : [],
    permit2: PERMIT2_ADDRESS,
    useElysiumQuote: true,
    isSwapConfigured: Boolean(a.hook && a.wrappedNative && a.universalRouter && a.poolManager),
  };
}
