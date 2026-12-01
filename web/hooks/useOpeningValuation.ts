"use client";

import { useReadContract } from "wagmi";
import { ballastFactoryV5Abi } from "@/lib/abisV5";
import { ELYSIUM_CHAIN_ID, getChainConfig } from "@/lib/chains/registry";
import type { CreateChainInfo } from "@/lib/create/capabilities";
import { openingValuation, type OpeningValuation } from "@/lib/create/openingValuation";

// The opening valuation for a NON-Robinhood chain, read live from the chain's
// factory opening tick (Elysium `openingTickWhype`) — the gen-5 analogue of gen-4's
// `useOpeningFdv`. Robinhood keeps its own `useOpeningFdv` (UNBACKED_TICK + ETH/USD
// feed) untouched, so its display stays byte-identical; this hook covers the chains
// that used to show "Set at launch".
//
// Elysium → "≈ 27 HYPE" (no HYPE/USD feed, so no USD line). Solana/BNB → planned
// (contracts not deployed yet, no concrete start price in the plan), so the preview
// shows "Planned" and Launch stays disabled. DISPLAY ONLY — never gates a launch.
export function useOpeningValuation(info: CreateChainInfo): OpeningValuation {
  const isElysium = info.networkId === ELYSIUM_CHAIN_ID;
  // Elysium's factory address resolves on the client via the hardcoded registry
  // default, so this read works without any new env var.
  const tickRes = useReadContract({
    address: getChainConfig(ELYSIUM_CHAIN_ID).addresses.factory,
    abi: ballastFactoryV5Abi,
    functionName: "openingTickWhype",
    chainId: ELYSIUM_CHAIN_ID,
    query: { enabled: isElysium },
  });

  if (isElysium) {
    const tick = tickRes.data !== undefined ? Number(tickRes.data) : undefined;
    // Denominated in the NATIVE symbol (HYPE), 1:1 with the WHYPE the pool pairs —
    // "≈ 27 HYPE" reads naturally. No HYPE/USD feed → no usdPerQuote → USD line hidden.
    return openingValuation({ networkId: info.networkId, quoteSymbol: info.nativeSymbol, tick });
  }
  // Solana / BNB — not deployed; planned with no concrete start price yet.
  return { symbol: info.nativeSymbol, planned: true };
}
