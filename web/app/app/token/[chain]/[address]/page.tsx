"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { chainIdFromSlug, DEFAULT_CHAIN_ID } from "@/lib/chains/registry";
import { useActiveChain } from "@/lib/chains/useActiveChain";
import { TokenDetail } from "@/components/app/token/TokenDetail";

// Chain-scoped token route: /app/token/<robinhood|elysium>/<address>. The chain is
// in the path so a token link is shareable AND unambiguous across the two chains.
// On mount it adopts the URL's chain as the active selection, so the wallet guard,
// the network picker, and every chain-scoped read on the page target the token's
// OWN chain (not whatever was last selected). An unknown slug falls back to the
// default chain. The bare /app/token/[address] route stays the default-chain URL.
export default function ChainScopedTokenPage() {
  const params = useParams();
  const slug = typeof params.chain === "string" ? params.chain : undefined;
  const chainId = chainIdFromSlug(slug) ?? DEFAULT_CHAIN_ID;

  const { activeChainId, setActiveChainId } = useActiveChain();
  useEffect(() => {
    if (activeChainId !== chainId) setActiveChainId(chainId);
  }, [chainId, activeChainId, setActiveChainId]);

  return <TokenDetail chainId={chainId} />;
}
