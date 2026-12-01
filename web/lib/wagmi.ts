import { fallback, http } from "viem";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { defineChain as defineAppKitChain, type AppKitNetwork } from "@reown/appkit/networks";
import { activeChain, PUBLIC_RPC_URL } from "./chain";
import { CHAIN_LIST, DEFAULT_CHAIN_ID, type ChainConfig } from "./chains/registry";

// Wallet layer. Imported ONLY by the /app provider, so no web3 (or reown) code is
// pulled into the marketing bundle.
//
// reown AppKit (WalletConnect v2) drives a multi-wallet picker — MetaMask, the
// WalletConnect QR, Binance/SafePal/Trust, and the searchable list — so a phone
// browser with no extension can still connect. The wagmi config comes from the
// AppKit adapter; wagmi hooks (useAccount, useSwitchChain, …) keep working as
// before on top of it.
//
// ONE APP, TWO CHAINS: BOTH Robinhood (4663) and Elysium (99901) are registered
// here, each with its OWN transport (reads for the selected chain route to the
// right upstream via wagmi's per-chain `transports` map — see lib/chains/registry
// and the chain-aware /api/rpc proxy). The 4663 transport is byte-identical to the
// single-chain build (no `?chainId` query), so the Robinhood experience is
// unchanged with only the existing env vars set.

export const projectId = process.env.NEXT_PUBLIC_REOWN_PROJECT_ID ?? "";
export const appKitEnabled = projectId.length > 0;

const isBrowser = typeof window !== "undefined";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

// The same-origin proxy path for a chain. 4663 keeps the bare "/api/rpc" (no query
// param → the proxy defaults to the default chain), so its request URL is unchanged
// from the single-chain build; every other chain carries an explicit `?chainId=`.
function proxyPath(chainId: number): string {
  return chainId === DEFAULT_CHAIN_ID ? "/api/rpc" : `/api/rpc?chainId=${chainId}`;
}

// Reads go through the same-origin /api/rpc proxy (dedicated key server-side),
// falling back to the chain's public RPC if the proxy errors.
//   1. SSR — a relative URL ("/api/rpc") has no origin on the server, so on the
//      server we talk to the public RPC directly. Only the browser uses the proxy.
//   2. Hangs — every http transport gets an explicit `timeout`, so a stalled
//      upstream fails FAST and the `fallback` moves to the next transport.
function transportFor(cfg: ChainConfig) {
  return isBrowser
    ? fallback(
        [
          http(proxyPath(cfg.id), { batch: true, timeout: 12_000, retryCount: 2 }),
          http(cfg.publicRpcUrl, { batch: true, timeout: 12_000, retryCount: 2 }),
        ],
        { rank: false },
      )
    : http(cfg.publicRpcUrl, { batch: true, timeout: 12_000, retryCount: 2 });
}

// AppKit's rpcUrls is DUAL-PURPOSE and that's the source of a real bug: it's both
// (a) what wallet_addEthereumChain hands an external wallet (must be a real,
// absolute, third-party-reachable URL) AND (b) what AppKit's OWN internal SDK reads
// directly for pre-connection checks, bypassing wagmi's `transports`. Pointing both
// at our own `/api/rpc` (as a full origin URL) fixes (b) for free while still
// satisfying (a) — our proxy IS a real, working, absolute RPC endpoint, per chain.
// Server-side `window` is absent, but AppKit only runs client-side.
function appkitRpcUrl(cfg: ChainConfig): string {
  return isBrowser ? `${window.location.origin}${proxyPath(cfg.id)}` : cfg.publicRpcUrl;
}

function toAppKitNetwork(cfg: ChainConfig): AppKitNetwork {
  return defineAppKitChain({
    id: cfg.id,
    caipNetworkId: cfg.caipNetworkId,
    chainNamespace: "eip155",
    name: cfg.chain.name,
    nativeCurrency: cfg.chain.nativeCurrency,
    rpcUrls: { default: { http: [appkitRpcUrl(cfg)] } },
    blockExplorers: { default: { name: "Explorer", url: cfg.explorerUrl } },
    contracts: { multicall3: { address: MULTICALL3 } },
  }) as AppKitNetwork;
}

// Both chains, ordered default-first (Robinhood). AppKit needs a non-empty tuple.
const APP_NETWORKS = CHAIN_LIST.map(toAppKitNetwork) as [AppKitNetwork, ...AppKitNetwork[]];

// The active network for THIS render's default chain (kept as the back-compat name
// many call sites import; `robinhoodNetwork` is the same alias).
export const activeNetwork =
  APP_NETWORKS.find((n) => n.id === activeChain.id) ?? APP_NETWORKS[0];
export const robinhoodNetwork = activeNetwork;

// Per-chain transports keyed by chain id — wagmi routes a read tagged
// `{ chainId }` to the matching upstream.
const TRANSPORTS = Object.fromEntries(
  CHAIN_LIST.map((cfg) => [cfg.id, transportFor(cfg)]),
);

// Legacy single-chain export kept so existing imports keep resolving; it is the
// default chain's transport.
export const RPC_TRANSPORT =
  TRANSPORTS[activeChain.id] ??
  (isBrowser
    ? fallback(
        [
          http("/api/rpc", { batch: true, timeout: 12_000, retryCount: 2 }),
          http(PUBLIC_RPC_URL, { batch: true, timeout: 12_000, retryCount: 2 }),
        ],
        { rank: false },
      )
    : http(PUBLIC_RPC_URL, { batch: true, timeout: 12_000, retryCount: 2 }));

export const wagmiAdapter = new WagmiAdapter({
  networks: APP_NETWORKS,
  // A non-empty string is required to construct the adapter; if the env var is
  // unset the AppKit modal isn't created (see lib/appkit.ts) and the connect
  // button falls back to injected wallets, so this placeholder is never used to
  // actually reach the WalletConnect relay.
  projectId: projectId || "ballast-no-projectid",
  ssr: true,
  transports: TRANSPORTS,
});

export const wagmiConfig = wagmiAdapter.wagmiConfig;

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
