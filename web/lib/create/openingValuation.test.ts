import { describe, it, expect } from "vitest";
import {
  openingFdvFromTick,
  openingValuation,
  formatOpeningFdv,
  formatOpeningUsd,
} from "./openingValuation";
import { ROBINHOOD_CHAIN_ID, ELYSIUM_CHAIN_ID, BNB_CHAIN_ID, SOLANA_NETWORK } from "@/lib/chains/registry";

// Live factory opening ticks (read on-chain 2026-12-01): Robinhood UNBACKED_TICK
// and Elysium openingTickWhype. The formula must reproduce the figures the app
// shows today from exactly these params.
const RH_UNBACKED_TICK = -207240; // → ≈ 1.00 ETH
const ELY_OPENING_TICK = -174300; // → ≈ 27 HYPE

describe("openingFdvFromTick — the gen-4 '≈ 1.00 ETH' formula, one per chain", () => {
  it("Robinhood factory params return ≈ 1.00 ETH (the number the page shows today)", () => {
    const fdv = openingFdvFromTick(RH_UNBACKED_TICK);
    expect(fdv).toBeCloseTo(1.0, 2); // 1.0003
    expect(formatOpeningFdv({ fdv, symbol: "ETH" })).toBe("≈ 1.00 ETH");
  });

  it("Elysium openingTickWhype returns ≈ 27 HYPE", () => {
    const fdv = openingFdvFromTick(ELY_OPENING_TICK);
    expect(fdv).toBeCloseTo(26.95, 1);
    expect(formatOpeningFdv({ fdv, symbol: "HYPE" })).toBe("≈ 27 HYPE");
  });

  it("price × supply: a tick of 0 is 1:1, so FDV == supply", () => {
    expect(openingFdvFromTick(0)).toBe(1_000_000_000);
  });
});

describe("openingValuation — per-chain resolution", () => {
  it("Robinhood: tick + ETH/USD feed → FDV in ETH + USD line", () => {
    const v = openingValuation({
      networkId: ROBINHOOD_CHAIN_ID,
      quoteSymbol: "ETH",
      tick: RH_UNBACKED_TICK,
      usdPerQuote: 2255,
    });
    expect(v.planned).toBe(false);
    expect(v.fdv).toBeCloseTo(1.0, 2);
    expect(v.usd).toBeCloseTo(2255, -2);
    expect(formatOpeningUsd(v)).toMatch(/^~\$2,2\d\d$/);
  });

  it("Elysium: tick but NO HYPE feed → FDV in HYPE, USD hidden", () => {
    const v = openingValuation({ networkId: ELYSIUM_CHAIN_ID, quoteSymbol: "HYPE", tick: ELY_OPENING_TICK });
    expect(v.planned).toBe(false);
    expect(formatOpeningFdv(v)).toBe("≈ 27 HYPE");
    expect(v.usd).toBeUndefined();
    expect(formatOpeningUsd(v)).toBe(""); // never the ETH price on another chain
  });

  it("BNB/Solana: no tick, planned FDV → flagged planned", () => {
    const bnb = openingValuation({ networkId: BNB_CHAIN_ID, quoteSymbol: "BNB", plannedFdv: 5 });
    expect(bnb.planned).toBe(true);
    expect(formatOpeningFdv(bnb)).toBe("≈ 5.00 BNB");
    const sol = openingValuation({ networkId: SOLANA_NETWORK, quoteSymbol: "SOL" });
    expect(sol.fdv).toBeUndefined();
    expect(formatOpeningFdv(sol)).toBe("—"); // unknown, never invented
  });

  it("never throws / never NaN on bad input — returns '—', never blocks a launch", () => {
    const v = openingValuation({ networkId: ELYSIUM_CHAIN_ID, quoteSymbol: "HYPE", tick: NaN });
    expect(formatOpeningFdv(v)).toBe("—");
    expect(formatOpeningFdv({ fdv: undefined, symbol: "SOL" })).toBe("—");
  });
});
