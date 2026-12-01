import { describe, it, expect } from "vitest";
import {
  parseCoinGecko,
  parsePythHermes,
  usdToE18,
  fetchHypeUsd,
  HYPE_COINGECKO_ID,
  HYPE_PYTH_FEED_ID,
} from "./hypePrice";

describe("hypePrice parsers", () => {
  it("parses CoinGecko simple-price", () => {
    expect(parseCoinGecko({ hyperliquid: { usd: 69.01 } })).toBe(69.01);
  });
  it("rejects bad/zero/negative CoinGecko values", () => {
    expect(parseCoinGecko({ hyperliquid: { usd: 0 } })).toBeUndefined();
    expect(parseCoinGecko({ hyperliquid: { usd: -1 } })).toBeUndefined();
    expect(parseCoinGecko({ hyperliquid: {} })).toBeUndefined();
    expect(parseCoinGecko({})).toBeUndefined();
    expect(parseCoinGecko(null)).toBeUndefined();
  });
  it("parses Pyth Hermes v2 price × 10^expo", () => {
    // 6901000000 × 10^-8 = 69.01
    expect(parsePythHermes({ parsed: [{ price: { price: "6901000000", expo: -8 } }] })).toBeCloseTo(69.01, 6);
  });
  it("rejects malformed Pyth payloads", () => {
    expect(parsePythHermes({ parsed: [] })).toBeUndefined();
    expect(parsePythHermes({})).toBeUndefined();
    expect(parsePythHermes({ parsed: [{ price: { price: "0", expo: -8 } }] })).toBeUndefined();
  });
  it("usdToE18 scales to 1e18 without float drift", () => {
    expect(usdToE18(69.01)).toBe(69_010_000n * 10n ** 12n);
    expect(usdToE18(1)).toBe(10n ** 18n);
  });
});

describe("fetchHypeUsd source order + graceful failure", () => {
  const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
  const bad = () => ({ ok: false, json: async () => ({}) }) as Response;

  it("prefers CoinGecko when it resolves", async () => {
    const r = await fetchHypeUsd((async (url: string) =>
      String(url).includes("coingecko") ? ok({ hyperliquid: { usd: 69 } }) : bad()) as typeof fetch);
    expect(r).toEqual({ usd: 69, source: "coingecko" });
  });
  it("falls back to Pyth when CoinGecko fails", async () => {
    const r = await fetchHypeUsd((async (url: string) =>
      String(url).includes("coingecko")
        ? bad()
        : ok({ parsed: [{ price: { price: "6900000000", expo: -8 } }] })) as typeof fetch);
    expect(r?.source).toBe("pyth");
    expect(r?.usd).toBeCloseTo(69, 6);
  });
  it("returns null (hide USD) when NO source resolves — never invents a number", async () => {
    const r = await fetchHypeUsd((async () => bad()) as typeof fetch);
    expect(r).toBeNull();
  });
  it("uses the documented HYPE ids", () => {
    expect(HYPE_COINGECKO_ID).toBe("hyperliquid");
    expect(HYPE_PYTH_FEED_ID).toMatch(/^0x4279e31c/);
  });
});
