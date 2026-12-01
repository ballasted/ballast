"use client";

import { useParams } from "next/navigation";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chains/registry";
import { TokenDetail } from "@/components/app/token/TokenDetail";

// The bare token route /app/token/<address> — the DEFAULT chain (gen-4, Robinhood),
// so every existing link is unchanged. The single `[seg]` segment is the token
// address. Chain-scoped tokens use the nested /app/token/<chain>/<address> route.
//
// Both routes share the SAME level-1 slug name (`seg`) ON PURPOSE: two sibling
// dynamic segments with DIFFERENT names (the old `[address]` vs `[chain]`) is a
// Next.js error that throws at runtime and 500s the whole app, even though
// `next build` passes. One name at each level is the only safe shape.
export default function TokenPage() {
  const params = useParams();
  const address = typeof params.seg === "string" ? params.seg : "";
  return <TokenDetail chainId={ROBINHOOD_CHAIN_ID} address={address} />;
}
