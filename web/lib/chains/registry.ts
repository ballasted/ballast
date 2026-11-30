import type { Address, Chain } from "viem";
import { robinhoodChain, elysiumChain } from "../chainProfile";
import { ELYSIUM_DEFAULTS } from "../contracts";

// ─────────────────────────────────────────────────────────────────────────────
// MULTI-CHAIN REGISTRY — the runtime source of truth for a SINGLE ballasted.fun
// app that serves BOTH chains at once (network selector), replacing the old
// build-time NEXT_PUBLIC_CHAIN switch.
//
//   4663  Robinhood Chain  — gen-4 (WETH + stock pairs, fixed 3% fee, treasury,
//                            Creator Fund). The RH fork v4 swap encoding.
//   99901 Elysium          — gen-5 (WHYPE-only pair, creator-picked 1–10% fee
//                            fixed-forever, on-chain limit orders, no treasury).
//
// Each entry carries everything chain-specific the UI/hooks need so nothing
// hardcodes a chain again: chain def, core addresses, generation, allowed pair
// assets, fee model, swap encoder key, explorer, and feature flags.
//
// SAFETY: this module is ADDITIVE. The legacy build-time path (lib/chainProfile
// `profile`/`activeChain`/`isElysium`) is untouched, so the existing Robinhood
// experience behaves exactly as today with only the existing env vars set.
// New multi-chain surfaces read THIS registry; the migration of the ~40 address
// constants in lib/contracts.ts to be registry-resolved is the next step.
// ─────────────────────────────────────────────────────────────────────────────

export type ChainId = 4663 | 99901;

export const DEFAULT_CHAIN_ID: ChainId = 4663;
/** The gen-4 (Robinhood) chain id — the default chain. */
export const ROBINHOOD_CHAIN_ID: ChainId = 4663;
/** The gen-5 (Elysium) chain id — the only gen-5 chain. */
export const ELYSIUM_CHAIN_ID: ChainId = 99901;

/** How a chain's v4 UniversalRouter wants its ExactInputSingle params encoded.
 *  Robinhood AND Elysium both use the `minHopPriceX36` fork struct — Elysium's
 *  router was verified on a 99901 fork to REQUIRE it (standard v4 calldata
 *  reverts). `standard-v4` is reserved for a future genuinely-stock v4 chain. */
export type SwapEncoding = "robinhood-fork" | "standard-v4";

export type FeeModel =
  | { kind: "fixed"; bps: number } // gen-4: protocol-set, read live from FeeConfig; bps is the display default
  | { kind: "creator-picked"; minBps: number; maxBps: number; fixedForever: true }; // gen-5

export type ChainFeatureFlags = {
  limitOrders: boolean;
  creatorFund: boolean;
  treasury: boolean;
  /** Stock-token (RWA) pairs selectable at launch (gen-4 only). */
  stockPairs: boolean;
};

export type ChainCoreAddresses = {
  factory?: Address;
  hook?: Address;
  seeder?: Address;
  poolManager?: Address;
  universalRouter?: Address;
  /** Wrapped native used as the primary pair quote asset (WETH / WHYPE). */
  wrappedNative?: Address;
  protocolFeeVault?: Address;
  safe?: Address;
};

export type ChainConfig = {
  id: ChainId;
  chain: Chain;
  generation: 4 | 5;
  /** Beta/label tag ("" on Robinhood, "Gen 5 · beta" on Elysium). */
  label: string;
  name: string;
  nativeSymbol: string; // ETH / HYPE
  quoteSymbol: string; // WETH / WHYPE
  explorerUrl: string;
  caipNetworkId: `eip155:${number}`;
  /** Public path to this chain's official logo file (web/public/chain/…). The ONE
   *  place a chain's mark lives — rendered via <ChainLogo chainId/>. */
  logo: string;
  /** Wallet-reachable public RPC (used for wallet_addEthereumChain + client fallback). */
  publicRpcUrl: string;
  swapEncoding: SwapEncoding;
  fee: FeeModel;
  features: ChainFeatureFlags;
  /** Core protocol addresses for chain-scoped reads/writes. */
  addresses: ChainCoreAddresses;
  /** Ponder indexer start block (L2) — Elysium only; 4663 indexes from factory genesis. */
  indexerStartBlock?: number;
};

const ROBINHOOD_PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
const ELYSIUM_PUBLIC_RPC = "https://rpc.elysium.kinetiq.xyz";

function envAddr(name: string): Address | undefined {
  const v = process.env[name];
  return v && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as Address) : undefined;
}

const ROBINHOOD_CONFIG: ChainConfig = {
  id: 4663,
  chain: robinhoodChain,
  generation: 4,
  label: "",
  name: "Robinhood Chain",
  nativeSymbol: "ETH",
  quoteSymbol: "WETH",
  explorerUrl: "https://robinhoodchain.blockscout.com",
  caipNetworkId: "eip155:4663",
  logo: "/chain/robinhood.png",
  publicRpcUrl: process.env.NEXT_PUBLIC_RPC_URL_4663 || ROBINHOOD_PUBLIC_RPC,
  swapEncoding: "robinhood-fork",
  fee: { kind: "fixed", bps: 300 }, // 3% display default; read live from FeeConfig
  features: { limitOrders: false, creatorFund: true, treasury: true, stockPairs: true },
  addresses: {
    factory: envAddr("NEXT_PUBLIC_FACTORY_ADDRESS"),
    hook: envAddr("NEXT_PUBLIC_V4_HOOK_ADDRESS"),
    seeder: envAddr("NEXT_PUBLIC_SEEDER_ADDRESS"),
    poolManager: envAddr("NEXT_PUBLIC_POOL_MANAGER_ADDRESS"),
    universalRouter: envAddr("NEXT_PUBLIC_UNIVERSAL_ROUTER_ADDRESS"),
    wrappedNative: envAddr("NEXT_PUBLIC_WETH_ADDRESS"),
  },
};

const ELYSIUM_CONFIG: ChainConfig = {
  id: 99901,
  chain: elysiumChain,
  generation: 5,
  label: "Gen 5 · beta",
  name: "Elysium",
  nativeSymbol: "HYPE",
  quoteSymbol: "WHYPE",
  explorerUrl: "https://elyscan.live",
  caipNetworkId: "eip155:99901",
  logo: "/chain/elysium.png",
  publicRpcUrl: process.env.NEXT_PUBLIC_RPC_URL_99901 || ELYSIUM_PUBLIC_RPC,
  // Verified on a 99901 fork: the UR requires the minHopPriceX36 fork field;
  // standard v4 calldata reverts. See lib/chainProfile.ts + scripts/elysiumEncDebug.mts.
  swapEncoding: "robinhood-fork",
  fee: { kind: "creator-picked", minBps: 100, maxBps: 1000, fixedForever: true },
  features: { limitOrders: true, creatorFund: false, treasury: false, stockPairs: false },
  addresses: {
    factory: envAddr("NEXT_PUBLIC_FACTORY_ADDRESS_99901") ?? ELYSIUM_DEFAULTS.factory,
    hook: envAddr("NEXT_PUBLIC_V4_HOOK_ADDRESS_99901") ?? ELYSIUM_DEFAULTS.hook,
    seeder: ELYSIUM_DEFAULTS.seeder,
    poolManager: ELYSIUM_DEFAULTS.poolManager,
    universalRouter: ELYSIUM_DEFAULTS.universalRouter,
    wrappedNative: ELYSIUM_DEFAULTS.whype,
    protocolFeeVault: ELYSIUM_DEFAULTS.protocolFeeVault,
    safe: ELYSIUM_DEFAULTS.safe,
  },
  indexerStartBlock: 3085053,
};

export const CHAINS: Record<ChainId, ChainConfig> = {
  4663: ROBINHOOD_CONFIG,
  99901: ELYSIUM_CONFIG,
};

/** Ordered for the network picker (default chain first). */
export const CHAIN_LIST: ChainConfig[] = [ROBINHOOD_CONFIG, ELYSIUM_CONFIG];

// ── Coming-soon networks (display-only) ──────────────────────────────────────
// Solana and BNB Chain are announced in the network picker but NOT yet functional
// (non-EVM / in progress), so they are deliberately NOT ChainConfigs and are not
// registered with wagmi — the picker renders them disabled with their own logo and
// a "live today — still building" note, and selecting one is a no-op. When each is
// ready it graduates to a real ChainConfig in CHAIN_LIST.
export type ComingSoonChain = {
  key: "solana" | "bnb";
  name: string;
  /** Short English note shown on the disabled picker entry. */
  note: string;
  logo: string;
};

export const COMING_SOON_CHAINS: ComingSoonChain[] = [
  { key: "solana", name: "Solana", note: "Live today — still building", logo: "/chain/solana.svg" },
  { key: "bnb", name: "BNB Chain", note: "Live today — still building", logo: "/chain/bnb.svg" },
];

// ── Logo resolution ──────────────────────────────────────────────────────────
// A chain's official logo lives in exactly one place: the file under
// web/public/chain/ referenced here. Keyed by numeric chain id AND by string key
// (robinhood/elysium/bnb/solana) so both EVM chains and the non-EVM Solana network
// resolve through the same <ChainLogo/> component. Never draw/recolor a logo — if a
// size looks wrong, change the size, not the file.
const CHAIN_LOGOS: Record<string, string> = {
  "4663": "/chain/robinhood.png",
  robinhood: "/chain/robinhood.png",
  "99901": "/chain/elysium.png",
  elysium: "/chain/elysium.png",
  "56": "/chain/bnb.svg",
  bnb: "/chain/bnb.svg",
  solana: "/chain/solana.svg",
};

/** The official logo path for a chain id (number) or network key (string). */
export function logoForChain(id: number | string): string | undefined {
  if (isSupportedChainId(Number(id))) return CHAINS[Number(id) as ChainId].logo;
  return CHAIN_LOGOS[String(id)];
}

/** Elysium's mark is a round, transparent PNG and must render round (never clipped
 *  into a square). Other marks render as-is. The <ChainLogo/> uses this to decide
 *  whether to apply `rounded-full`. */
export function isRoundLogo(id: number | string): boolean {
  return String(id) === "99901" || String(id) === "elysium";
}

export function isSupportedChainId(id: number): id is ChainId {
  return id === 4663 || id === 99901;
}

/** The chain config for an id, defaulting to Robinhood for anything unknown. */
export function getChainConfig(id: number | undefined): ChainConfig {
  return id && isSupportedChainId(id) ? CHAINS[id] : CHAINS[DEFAULT_CHAIN_ID];
}

/** URL slug ↔ chain id, for chain-scoped routes like /token/elysium/0x… */
export const CHAIN_SLUGS: Record<ChainId, string> = { 4663: "robinhood", 99901: "elysium" };
const SLUG_TO_ID: Record<string, ChainId> = { robinhood: 4663, elysium: 99901 };
export function chainIdFromSlug(slug: string | undefined): ChainId | undefined {
  return slug ? SLUG_TO_ID[slug.toLowerCase()] : undefined;
}

/** A token page URL, chain-scoped when the token isn't on the default chain. The
 *  bare /app/token/[address] route stays the default-chain (Robinhood) URL so every
 *  existing gen-4 link is unchanged; an Elysium token links to its `[chain]` route. */
export function tokenHref(address: string, chainId?: number): string {
  if (chainId && chainId !== DEFAULT_CHAIN_ID && isSupportedChainId(chainId)) {
    return `/app/token/${CHAIN_SLUGS[chainId]}/${address}`;
  }
  return `/app/token/${address}`;
}

// ── Per-chain server RPC resolution ──────────────────────────────────────────
// Server-side reads (/api/rpc proxy, indexer cron, TG poll) resolve the upstream
// per chain: RPC_UPSTREAM_URL_<id> first. For 4663 the legacy RPC_UPSTREAM_URL is
// honored as a fallback so PRODUCTION KEEPS WORKING before the new var is added.
export function getServerRpcUrl(id: number): string {
  const cfg = getChainConfig(id);
  const perChain = process.env[`RPC_UPSTREAM_URL_${cfg.id}`];
  if (perChain) return perChain;
  if (cfg.id === DEFAULT_CHAIN_ID && process.env.RPC_UPSTREAM_URL) {
    return process.env.RPC_UPSTREAM_URL;
  }
  return cfg.publicRpcUrl;
}
