import { describe, it, expect } from "vitest";
import {
  CHAINS,
  CHAIN_LIST,
  DEFAULT_CHAIN_ID,
  ROBINHOOD_CHAIN_ID,
  ELYSIUM_CHAIN_ID,
  getChainConfig,
  isSupportedChainId,
  chainIdFromSlug,
  CHAIN_SLUGS,
  getServerRpcUrl,
  tokenHref,
  SOLANA_NETWORK_INFO,
  BNB_CHAIN_ID,
  logoForChain,
} from "./registry";

describe("chain registry", () => {
  it("has both chains with the right generation + default", () => {
    expect(DEFAULT_CHAIN_ID).toBe(4663);
    expect(CHAINS[4663].generation).toBe(4);
    expect(CHAINS[99901].generation).toBe(5);
    expect(CHAIN_LIST.map((c) => c.id)).toEqual([4663, 99901, 56]);
  });

  it("carries the correct per-chain product differences", () => {
    // Robinhood: fixed fee, treasury + stock pairs + creator fund, no limit orders.
    const rh = CHAINS[4663];
    expect(rh.fee).toEqual({ kind: "fixed", bps: 300 });
    expect(rh.features).toEqual({ limitOrders: false, creatorFund: true, treasury: true, stockPairs: true });
    expect(rh.quoteSymbol).toBe("WETH");
    expect(rh.label).toBe("");

    // Elysium: creator-picked 1–10% fixed-forever, limit orders, no treasury/stock/fund.
    const ely = CHAINS[99901];
    expect(ely.fee).toEqual({ kind: "creator-picked", minBps: 100, maxBps: 1000, fixedForever: true });
    expect(ely.features).toEqual({ limitOrders: true, creatorFund: false, treasury: false, stockPairs: false });
    expect(ely.quoteSymbol).toBe("WHYPE");
    expect(ely.label).toBe("Gen 5 · beta");
  });

  it("both chains use the verified robinhood-fork swap encoding", () => {
    // Elysium's UR was proven on a 99901 fork to require the minHopPriceX36 field.
    expect(CHAINS[4663].swapEncoding).toBe("robinhood-fork");
    expect(CHAINS[99901].swapEncoding).toBe("robinhood-fork");
  });

  it("ships the verified gen-5 core addresses for 99901", () => {
    expect(CHAINS[99901].addresses.factory).toBe("0x24c9582C31a7B890dC51D51e99E1283880Bc4bEE");
    expect(CHAINS[99901].addresses.hook).toBe("0x3F5b07E06A16E0A1da416D29B64C1f9DC48A12Cc");
    expect(CHAINS[99901].addresses.wrappedNative).toBe("0xbA876237B0F021A6c6D852d6c26E107997cC5E81");
    expect(CHAINS[99901].indexerStartBlock).toBe(3085053);
  });

  it("falls back to the default chain for unknown ids", () => {
    expect(isSupportedChainId(4663)).toBe(true);
    expect(isSupportedChainId(1)).toBe(false);
    expect(getChainConfig(1).id).toBe(4663);
    expect(getChainConfig(undefined).id).toBe(4663);
    expect(getChainConfig(99901).id).toBe(99901);
  });

  it("round-trips chain slugs for chain-scoped routes", () => {
    expect(CHAIN_SLUGS[99901]).toBe("elysium");
    expect(chainIdFromSlug("elysium")).toBe(99901);
    expect(chainIdFromSlug("robinhood")).toBe(4663);
    expect(chainIdFromSlug("nope")).toBeUndefined();
    expect(chainIdFromSlug(undefined)).toBeUndefined();
  });

  it("resolves a public RPC per chain with no env set", () => {
    // With no RPC_UPSTREAM_URL_* and no RPC_UPSTREAM_URL, each chain uses its public RPC.
    expect(getServerRpcUrl(4663)).toContain("robinhood");
    expect(getServerRpcUrl(99901)).toContain("elysium");
  });

  it("exposes the named chain ids", () => {
    expect(ROBINHOOD_CHAIN_ID).toBe(4663);
    expect(ELYSIUM_CHAIN_ID).toBe(99901);
    expect(DEFAULT_CHAIN_ID).toBe(ROBINHOOD_CHAIN_ID);
  });

  it("builds chain-scoped token hrefs only for non-default chains", () => {
    const addr = "0x1111111111111111111111111111111111111111";
    // Default chain (Robinhood) keeps the bare route so existing links are unchanged.
    expect(tokenHref(addr, 4663)).toBe(`/app/token/${addr}`);
    expect(tokenHref(addr)).toBe(`/app/token/${addr}`);
    // Elysium is chain-scoped.
    expect(tokenHref(addr, 99901)).toBe(`/app/token/elysium/${addr}`);
    // Unknown chain falls back to the bare route.
    expect(tokenHref(addr, 1)).toBe(`/app/token/${addr}`);
  });

  it("registers BNB (56) as a real EVM chain with empty (not-yet-deployed) addresses", () => {
    expect(BNB_CHAIN_ID).toBe(56);
    expect(isSupportedChainId(56)).toBe(true);
    const bnb = getChainConfig(56);
    expect(bnb.name).toBe("BNB Chain");
    // "soon" (not "beta") — BNB is coming-soon, not a live beta, in the picker.
    expect(bnb.label).toBe("soon");
    expect(bnb.nativeSymbol).toBe("BNB");
    // Ballast stack not deployed on BNB yet → no core addresses.
    expect(bnb.addresses.factory).toBeUndefined();
    expect(bnb.addresses.hook).toBeUndefined();
    expect(CHAIN_LIST.map((c) => c.id)).toEqual([4663, 99901, 56]);
    expect(chainIdFromSlug("bnb")).toBe(56);
  });

  it("exposes Solana as a non-EVM selectable network (not a wagmi chain)", () => {
    expect(SOLANA_NETWORK_INFO.key).toBe("solana");
    expect(SOLANA_NETWORK_INFO.label).toBe("soon");
    // Solana is NOT an EVM chain id.
    expect(isSupportedChainId(Number("solana"))).toBe(false);
  });

  it("resolves a logo for every network", () => {
    expect(logoForChain(4663)).toContain("robinhood");
    expect(logoForChain(99901)).toContain("elysium");
    expect(logoForChain(56)).toContain("bnb");
    expect(logoForChain("solana")).toContain("solana");
  });
});
