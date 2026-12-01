"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { chainIdFromSlug, DEFAULT_CHAIN_ID } from "@/lib/chains/registry";
import { useActiveChain } from "@/lib/chains/useActiveChain";
import { TokenDetail } from "@/components/app/token/TokenDetail";

// Chain-scoped token route: /app/token/<robinhood|elysium>/<address>. Level 1 is
// `[seg]` (the chain slug — same slug NAME as the bare route's segment, which is what
// keeps Next.js from erroring on sibling dynamic paths); level 2 is the token address.
// On mount it adopts the URL's chain as the active selection so the wallet guard, the
// network picker, and every chain-scoped read target the token's OWN chain. An unknown
// chain slug falls back to the default chain.
export default function ChainScopedTokenPage() {
  const params = useParams();
  const chainSlug = typeof params.seg === "string" ? params.seg : undefined;
  const address = typeof params.address === "string" ? params.address : "";
  const chainId = chainIdFromSlug(chainSlug) ?? DEFAULT_CHAIN_ID;

  const { activeChainId, setActiveChainId } = useActiveChain();
  useEffect(() => {
    if (activeChainId !== chainId) setActiveChainId(chainId);
  }, [chainId, activeChainId, setActiveChainId]);

  return <TokenDetail chainId={chainId} address={address} />;
}
