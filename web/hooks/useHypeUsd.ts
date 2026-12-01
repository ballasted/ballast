"use client";

import { useEffect, useState } from "react";
import { usdToE18 } from "@/lib/hypePrice";

export type HypeUsdState = {
  /** HYPE/USD as a float, or undefined when no source resolved (UI hides USD then). */
  usd?: number;
  /** HYPE/USD scaled to 1e18 (matches the ETH/USD 1e18 convention in useBacking). */
  usd1e18?: bigint;
  source?: "coingecko" | "pyth";
  isLoading: boolean;
};

// HYPE/USD for Elysium, read from our `/api/price/hype` proxy (CoinGecko → Pyth).
// Elysium's HYPE is Hyperliquid's bridged HYPE, so this is a real price — NEVER the
// ETH price. When it can't resolve, `usd` is undefined and callers hide USD.
export function useHypeUsd(): HypeUsdState {
  const [state, setState] = useState<HypeUsdState>({ isLoading: true });

  useEffect(() => {
    let alive = true;
    fetch("/api/price/hype")
      .then((r) => r.json())
      .then((j: { usd?: number | null; source?: "coingecko" | "pyth" }) => {
        if (!alive) return;
        const usd = typeof j.usd === "number" && Number.isFinite(j.usd) && j.usd > 0 ? j.usd : undefined;
        setState({
          usd,
          usd1e18: usd !== undefined ? usdToE18(usd) : undefined,
          source: j.source,
          isLoading: false,
        });
      })
      .catch(() => {
        if (alive) setState({ isLoading: false });
      });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}
