"use client";

import { CreateFlow } from "./CreateFlow";
import { useActiveNetworkId } from "@/lib/chains/useActiveChain";

// Every chain renders the SAME Robinhood (gen-4) create page — one shared UI — with
// only a per-chain adapter building the contract call and capability flags disabling
// what a chain's deployed contracts don't support. Robinhood (the default network)
// renders byte-identically to before.
export function CreateForChain() {
  const networkId = useActiveNetworkId();
  return <CreateFlow networkId={networkId} />;
}
