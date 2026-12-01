// ─────────────────────────────────────────────────────────────────────────────
// HYPE / USD price for Elysium (chain 99901).
//
// Elysium is Kinetiq's Arbitrum-Orbit L2 whose native gas token is HYPE, bridged
// 1:1 from HyperEVM with NO wrapper — i.e. it is Hyperliquid's HYPE, the same asset
// with a well-known USD price. WHYPE (0xbA87…5E81) is its ERC-20 wrapper. So a
// Hyperliquid HYPE/USD quote is valid for Elysium WHYPE.
//   Refs: https://www.quicknode.com/guides/hyperliquid/what-is-elysium
//         https://elysium.kinetiq.xyz/docs/contract-addresses
//
// Sources, highest-trust first (documented in the PR):
//   1. CoinGecko `hyperliquid` simple-price (primary — simple, widely-used aggregate)
//   2. Pyth Hermes HYPE/USD (fallback — decentralized; OFF-CHAIN only, no Pyth
//      contract on 99901)
// A verified on-chain WHYPE/USDC Elysium pool would be preferred but its address +
// liquidity are not yet verified on-chain, so it is intentionally NOT used here.
//
// NEVER reuse the ETH price. NEVER price WHYPE off kHYPE (Kinetiq staked HYPE) or
// KNTQ — those are distinct tokens with their own prices. If no source resolves,
// return null and the UI hides USD (shows WHYPE) rather than inventing a number.
// ─────────────────────────────────────────────────────────────────────────────

/** Pyth `Crypto.HYPE/USD` price-feed id. */
export const HYPE_PYTH_FEED_ID =
  "0x4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b";
/** CoinGecko coin id for Hyperliquid HYPE. */
export const HYPE_COINGECKO_ID = "hyperliquid";

export type HypeUsd = { usd: number; source: "coingecko" | "pyth" };

/** CoinGecko simple-price: { hyperliquid: { usd: 1234.5 } }. */
export function parseCoinGecko(json: unknown): number | undefined {
  const v = (json as { hyperliquid?: { usd?: unknown } })?.hyperliquid?.usd;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

/** Pyth Hermes v2 latest: { parsed: [ { price: { price: "...", expo: -8 } } ] }. */
export function parsePythHermes(json: unknown): number | undefined {
  const p = (json as { parsed?: Array<{ price?: { price?: unknown; expo?: unknown } }> })?.parsed?.[0]?.price;
  if (!p) return undefined;
  const mant = Number(p.price);
  const expo = Number(p.expo);
  if (!Number.isFinite(mant) || !Number.isFinite(expo)) return undefined;
  const v = mant * Math.pow(10, expo);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

const COINGECKO_URL = `https://api.coingecko.com/api/v3/simple/price?ids=${HYPE_COINGECKO_ID}&vs_currencies=usd`;
const PYTH_URL = `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${HYPE_PYTH_FEED_ID}`;

/** Fetch HYPE/USD: CoinGecko first, Pyth Hermes fallback. null if neither resolves. */
export async function fetchHypeUsd(fetchImpl: typeof fetch = fetch): Promise<HypeUsd | null> {
  try {
    const r = await fetchImpl(COINGECKO_URL, { headers: { accept: "application/json" } });
    if (r.ok) {
      const usd = parseCoinGecko(await r.json());
      if (usd !== undefined) return { usd, source: "coingecko" };
    }
  } catch {
    /* fall through to Pyth */
  }
  try {
    const r = await fetchImpl(PYTH_URL, { headers: { accept: "application/json" } });
    if (r.ok) {
      const usd = parsePythHermes(await r.json());
      if (usd !== undefined) return { usd, source: "pyth" };
    }
  } catch {
    /* give up — caller hides USD */
  }
  return null;
}

/** USD (float) → 1e18-scaled bigint, matching the ETH/USD 1e18 convention elsewhere. */
export function usdToE18(usd: number): bigint {
  // Route through 1e6 to keep precision without float drift on the full 1e18.
  return (BigInt(Math.round(usd * 1e6)) * 10n ** 12n);
}
