import {
  ROBINHOOD_CHAIN_ID,
  ELYSIUM_CHAIN_ID,
  getChainConfig,
  type NetworkId,
  SOLANA_NETWORK,
} from "@/lib/chains/registry";
import { FACTORY_ADDRESS } from "@/lib/contracts";

// ─────────────────────────────────────────────────────────────────────────────
// CREATE CAPABILITIES — which Robinhood (gen-4) create features a given network's
// DEPLOYED contracts support. The Create page is ONE shared UI on every network;
// where a capability is false the section renders in the same layout but disabled,
// labeled "Not on this chain yet" — never faked, and no call the contract can't
// take is ever sent. See docs/multichain-create-parity.md for the decision record.
// ─────────────────────────────────────────────────────────────────────────────

export type CreateCapabilities = {
  stockPairs: boolean;       // pair against AssetRegistry stock/RWA assets
  treasuryBacking: boolean;  // ProjectTreasury deposit + backing-per-token
  chainlinkPricing: boolean; // Chainlink-priced backing
  feeRouterBuckets: boolean; // gen-4 5-bucket FeeRouter (creator/treasury/buyback/parentBurn/rewards)
  teamSplit: boolean;        // CreatorSplitter
  parentBurn: boolean;       // FeeRouter v2 parent-burn family
  limitOrders: boolean;      // on-chain limit orders (gen-5 hook)
  creatorFee: boolean;       // creator-picked swap fee (1–10%) + gen-5 3-bucket split
};

export type CreateChainInfo = {
  networkId: NetworkId;
  /** EVM chain id used for the launch call (Robinhood/Elysium/BNB). */
  chainId: number;
  isSolana: boolean;
  isEvm: boolean;
  /** gen-5-style factory (Elysium/BNB) vs gen-4 (Robinhood). */
  gen5: boolean;
  /** The Ballast factory is deployed on this network → launching is possible. */
  launchable: boolean;
  name: string;
  quoteSymbol: string;
  nativeSymbol: string;
  capabilities: CreateCapabilities;
};

const NONE: CreateCapabilities = {
  stockPairs: false,
  treasuryBacking: false,
  chainlinkPricing: false,
  feeRouterBuckets: false,
  teamSplit: false,
  parentBurn: false,
  limitOrders: false,
  creatorFee: false,
};

const ROBINHOOD_CAPS: CreateCapabilities = {
  stockPairs: true,
  treasuryBacking: true,
  chainlinkPricing: true,
  feeRouterBuckets: true,
  teamSplit: true,
  parentBurn: true,
  limitOrders: false,
  creatorFee: false, // protocol-fixed fee on gen-4
};

const ELYSIUM_CAPS: CreateCapabilities = {
  ...NONE,
  limitOrders: true,
  creatorFee: true, // creator picks 1–10%, fixed forever (the deployed hook requires it)
};

export function createChainInfo(network: NetworkId): CreateChainInfo {
  if (network === SOLANA_NETWORK) {
    return {
      networkId: network,
      chainId: ROBINHOOD_CHAIN_ID, // unused (non-EVM); keeps type simple
      isSolana: true,
      isEvm: false,
      gen5: false,
      launchable: false, // Meteora/program not built yet → Launch disabled
      name: "Solana",
      quoteSymbol: "SOL",
      nativeSymbol: "SOL",
      capabilities: NONE,
    };
  }
  const cfg = getChainConfig(network);
  const gen5 = cfg.generation === 5;
  const caps =
    cfg.id === ROBINHOOD_CHAIN_ID ? ROBINHOOD_CAPS : cfg.id === ELYSIUM_CHAIN_ID ? ELYSIUM_CAPS : NONE;
  // Launchable only when the Ballast factory is actually deployed on this chain.
  // CRITICAL (prod regression fix): Robinhood resolves its factory from the gen-4
  // BUILD-TIME constant `FACTORY_ADDRESS` (a STATIC `process.env.NEXT_PUBLIC_FACTORY_ADDRESS`
  // literal that Next.js inlines into the client bundle) — the SAME source the gen-4
  // launch runner uses. The registry's `cfg.addresses.factory` comes from `envAddr(name)`,
  // a DYNAMIC `process.env[name]` lookup that Next.js canNOT inline for the client, so it
  // is `undefined` in production and wrongly disabled Robinhood. Robinhood depends on NO
  // new env var — only its existing build-time constant, exactly as before.
  const launchable =
    cfg.id === ROBINHOOD_CHAIN_ID ? Boolean(FACTORY_ADDRESS) : Boolean(cfg.addresses.factory);
  return {
    networkId: network,
    chainId: cfg.id,
    isSolana: false,
    isEvm: true,
    gen5,
    launchable,
    name: cfg.name,
    quoteSymbol: cfg.quoteSymbol,
    nativeSymbol: cfg.nativeSymbol,
    capabilities: caps,
  };
}
