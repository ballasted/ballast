"use client";

import { useReadContracts } from "wagmi";
import type { Address, Hex } from "viem";
import { ELYSIUM_CHAIN_ID, getChainConfig } from "@/lib/chains/registry";
import { poolKeyForToken, poolId, tokenIsCurrency0, tokenPriceInQuote } from "@/lib/pool";
import { poolManagerExtsloadAbi, poolStateSlot } from "@/lib/elysiumQuote";
import { liveQuery } from "@/lib/refresh";

const MASK_160 = (1n << 160n) - 1n;

// Price of each Elysium token in WHYPE (1e18 whole-unit price), read live from the
// PoolManager's slot0 via `extsload` — the SAME source `quoteElysiumExactIn`/the
// Elysium token view use, batched into one multicall for a whole list. Elysium has
// no deployed StateView, so this is how gen-5 gets a pool price the way gen-4 reads
// StateView.getSlot0. Returns a lowercase-token → priceWhype map; tokens whose pool
// isn't initialised yet are simply absent (→ no price, UI falls back to "—").
export function useElysiumPrices(tokens: Address[]): Record<string, bigint> {
  const cfg = getChainConfig(ELYSIUM_CHAIN_ID);
  const poolManager = cfg.addresses.poolManager;
  const whype = cfg.addresses.wrappedNative;
  const hook = cfg.addresses.hook;

  const valid =
    poolManager && whype && hook
      ? tokens
          .map((t) => {
            const key = poolKeyForToken(t, whype, hook);
            return key ? { token: t, slot: poolStateSlot(poolId(key)) } : null;
          })
          .filter((x): x is { token: Address; slot: Hex } => x !== null)
      : [];

  const res = useReadContracts({
    allowFailure: true,
    contracts: valid.map((v) => ({
      address: poolManager!,
      abi: poolManagerExtsloadAbi,
      functionName: "extsload",
      args: [v.slot],
      chainId: ELYSIUM_CHAIN_ID,
    })),
    query: liveQuery(valid.length > 0),
  });

  const out: Record<string, bigint> = {};
  valid.forEach((v, i) => {
    const r = res.data?.[i];
    if (r?.status !== "success") return;
    const sqrtPriceX96 = BigInt(r.result as Hex) & MASK_160;
    if (sqrtPriceX96 === 0n) return; // uninitialised pool
    // WHYPE is 18-decimal, so quoteDecimals = 18.
    out[v.token.toLowerCase()] = tokenPriceInQuote(sqrtPriceX96, tokenIsCurrency0(v.token, whype!), 18);
  });
  return out;
}
