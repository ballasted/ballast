import { describe, it, expect } from "vitest";
import { swapConfigForChain } from "./swapConfig";
import { ELYSIUM_DEFAULTS } from "../contracts";

describe("swapConfigForChain", () => {
  it("resolves gen-5 (Elysium) from the registry regardless of the build flag", () => {
    const cfg = swapConfigForChain(99901);
    expect(cfg.chainId).toBe(99901);
    expect(cfg.generation).toBe(5);
    // Gen-5 has no V4Quoter → quotes from live pool state.
    expect(cfg.useElysiumQuote).toBe(true);
    expect(cfg.quoter).toBeUndefined();
    expect(cfg.stateView).toBeUndefined();
    // Core addresses come from the verified gen-5 defaults.
    expect(cfg.wrappedNative).toBe(ELYSIUM_DEFAULTS.whype);
    expect(cfg.universalRouter).toBe(ELYSIUM_DEFAULTS.universalRouter);
    expect(cfg.poolManager).toBe(ELYSIUM_DEFAULTS.poolManager);
    expect(cfg.hooks).toEqual([ELYSIUM_DEFAULTS.hook]);
    // All gen-5 core present → swap configured even with no env vars set.
    expect(cfg.isSwapConfigured).toBe(true);
  });

  it("marks gen-4 (Robinhood) as the V4Quoter path", () => {
    const cfg = swapConfigForChain(4663);
    expect(cfg.chainId).toBe(4663);
    expect(cfg.generation).toBe(4);
    expect(cfg.useElysiumQuote).toBe(false);
  });

  it("defaults to the default chain (4663) with no argument", () => {
    expect(swapConfigForChain().chainId).toBe(4663);
  });

  it("shares the canonical Permit2 across chains", () => {
    expect(swapConfigForChain(4663).permit2).toBe(swapConfigForChain(99901).permit2);
  });
});
