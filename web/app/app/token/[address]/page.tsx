"use client";

import { ROBINHOOD_CHAIN_ID } from "@/lib/chains/registry";
import { TokenDetail } from "@/components/app/token/TokenDetail";

// The bare token route is the DEFAULT chain (gen-4, Robinhood) — every existing
// link is unchanged. Elysium tokens are reached via /app/token/elysium/[address].
export default function TokenDetailPage() {
  return <TokenDetail chainId={ROBINHOOD_CHAIN_ID} />;
}
