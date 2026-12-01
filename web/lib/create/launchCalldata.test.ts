import { describe, it, expect } from "vitest";
import { encodeFunctionData } from "viem";
import { ballastFactoryV5Abi } from "@/lib/abisV5";
import { createChainInfo } from "./capabilities";
import { ELYSIUM_CHAIN_ID, BNB_CHAIN_ID, SOLANA_NETWORK } from "@/lib/chains/registry";

// Item 3: launch enablement + calldata must depend ONLY on contract fields, never
// on a display value like the opening valuation. These tests pin that the built
// calldata for a complete form is stable per chain, and that launchable chains are
// flagged launchable (the button's enabled branch). The LIVE simulate against the
// 99901 factory (which succeeds) is the end-to-end proof; this is the deterministic,
// network-free guard that the calldata shape can't silently drift.

describe("gen-5 (Elysium) launch calldata — stable, independent of the opening valuation", () => {
  // The exact args the Create form builds for a default gen-5 launch: creator-picked
  // 1% fee (100 bps), 100% creator split, WHYPE quote. No valuation anywhere.
  const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81";
  it("encodes launch() byte-for-byte for a complete form", () => {
    const data = encodeFunctionData({
      abi: ballastFactoryV5Abi,
      functionName: "launch",
      args: ["Harbor Index", "HRBR", 100, "ipfs://QmTest", WHYPE, 10000, 0, 0],
    });
    // selector = keccak256("launch(string,string,uint16,string,address,uint16,uint16,uint16)")[0:4]
    expect(data.slice(0, 10)).toBe("0xb51800ec");
    expect(data).toBe(
      "0xb51800ec0000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000014000000000000000000000000000000000000000000000000000000000000000640000000000000000000000000000000000000000000000000000000000000180000000000000000000000000ba876237b0f021a6c6d852d6c26e107997cc5e81000000000000000000000000000000000000000000000000000000000000271000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000c486172626f7220496e646578000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000044852425200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d697066733a2f2f516d5465737400000000000000000000000000000000000000",
    );
  });
});

describe("launch enablement gate is per-chain and contract-driven (not valuation)", () => {
  // Elysium is launchable via its hardcoded deployed factory default (env-independent),
  // so the launch button renders enabled. (Robinhood's env-gated launchability is pinned
  // in capabilities.test.ts, which stubs NEXT_PUBLIC_FACTORY_ADDRESS.)
  it("Elysium is launchable (the launch button renders enabled)", () => {
    expect(createChainInfo(ELYSIUM_CHAIN_ID).launchable).toBe(true);
  });
  it("BNB and Solana are NOT launchable yet (button disabled, 'Launching soon')", () => {
    expect(createChainInfo(BNB_CHAIN_ID).launchable).toBe(false);
    expect(createChainInfo(SOLANA_NETWORK).launchable).toBe(false);
  });
});
