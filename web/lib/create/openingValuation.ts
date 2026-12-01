import { ROBINHOOD_CHAIN_ID, ELYSIUM_CHAIN_ID, type NetworkId } from "@/lib/chains/registry";

// ─────────────────────────────────────────────────────────────────────────────
// OPENING VALUATION — the pool's fully-diluted valuation at launch, computed the
// SAME way on every chain and the SAME way gen-4 derives "≈ 1.00 ETH": the factory
// opens the pool at a fixed tick, so price = 1.0001^tick quote/token and
// FDV = price × total supply (1B). It is read from the deployed factory's opening
// tick (Robinhood `UNBACKED_TICK`, Elysium `openingTickWhype`), never guessed.
//
// This is a DISPLAY value only. Launch enablement and calldata must NEVER depend on
// it — a missing valuation shows "—", it never blocks a launch.
// ─────────────────────────────────────────────────────────────────────────────

/** 1B tokens, 18 decimals — the factory TOTAL_SUPPLY on every chain. */
export const SUPPLY_WHOLE = 1_000_000_000;

/**
 * FDV in quote-asset WHOLE units from an opening tick. price = 1.0001^tick
 * quote/token; FDV = price × supply. Given Robinhood's UNBACKED_TICK (-207240)
 * this returns ≈ 1.0003 → "≈ 1.00 ETH"; given Elysium's openingTickWhype
 * (-174300) it returns ≈ 26.95 → "≈ 27 HYPE".
 */
export function openingFdvFromTick(tick: number, supplyWhole: number = SUPPLY_WHOLE): number {
  return Math.pow(1.0001, tick) * supplyWhole;
}

export type OpeningValuation = {
  /** FDV in quote whole units; undefined when there is no source yet. */
  fdv?: number;
  /** The quote asset the FDV is denominated in (ETH / HYPE / SOL / BNB). */
  symbol: string;
  /** USD FDV — ONLY when a real price feed for the quote exists (ETH/USD on Robinhood). */
  usd?: number;
  /** True when the number comes from a PLANNED config (chain not deployed yet). */
  planned: boolean;
};

export type OpeningValuationInput = {
  networkId: NetworkId;
  quoteSymbol: string;
  /** Opening tick read live from the chain's factory. Present → real valuation. */
  tick?: number;
  /** USD per 1 quote unit, only when a real feed exists (e.g. ETH/USD). */
  usdPerQuote?: number;
  /** Planned FDV (whole quote units) for a chain whose contracts aren't deployed yet. */
  plannedFdv?: number;
};

/** Resolve the opening valuation for a chain from whatever source it has. */
export function openingValuation(i: OpeningValuationInput): OpeningValuation {
  if (i.tick !== undefined && Number.isFinite(i.tick)) {
    const fdv = openingFdvFromTick(i.tick);
    return {
      fdv,
      symbol: i.quoteSymbol,
      usd: i.usdPerQuote !== undefined && Number.isFinite(i.usdPerQuote) ? fdv * i.usdPerQuote : undefined,
      planned: false,
    };
  }
  if (i.plannedFdv !== undefined && Number.isFinite(i.plannedFdv)) {
    return { fdv: i.plannedFdv, symbol: i.quoteSymbol, planned: true };
  }
  return { symbol: i.quoteSymbol, planned: false };
}

/** "≈ 1.00 ETH" / "≈ 27 HYPE" — 2dp under 10 (ETH-scale), whole number at/above. "—" when unknown. */
export function formatOpeningFdv(v: Pick<OpeningValuation, "fdv" | "symbol">): string {
  if (v.fdv === undefined || !Number.isFinite(v.fdv)) return "—";
  const num = v.fdv >= 10 ? Math.round(v.fdv).toLocaleString("en") : v.fdv.toFixed(2);
  return `≈ ${num} ${v.symbol}`;
}

/** "~$2,268" when a USD figure exists, else "". */
export function formatOpeningUsd(v: Pick<OpeningValuation, "usd">): string {
  if (v.usd === undefined || !Number.isFinite(v.usd) || v.usd <= 0) return "";
  return `~$${Math.round(v.usd).toLocaleString("en")}`;
}

// Whether a chain is the default (Robinhood) — the only one with a live pre-launch
// USD source today. Kept here so UI + tests agree on the discriminator (networkId,
// never the placeholder chainId).
export function isRobinhood(networkId: NetworkId): boolean {
  return networkId === ROBINHOOD_CHAIN_ID;
}
export function isElysium(networkId: NetworkId): boolean {
  return networkId === ELYSIUM_CHAIN_ID;
}
