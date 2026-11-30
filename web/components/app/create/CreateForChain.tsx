"use client";

import { CreateFlow } from "./CreateFlow";
import { CreateFlowV5 } from "./CreateFlowV5";
import { useActiveChainId } from "@/lib/chains/useActiveChain";
import { getChainConfig } from "@/lib/chains/registry";

// Picks the gen-4 (Robinhood) or gen-5 (Elysium) create flow from the RUNTIME
// selected chain (network picker) — not a build-time flag. The Robinhood flow is
// the default-chain case, so with no selection this renders exactly as before.
export function CreateForChain() {
  const chainId = useActiveChainId();
  const gen5 = getChainConfig(chainId).generation === 5;
  return gen5 ? <CreateFlowV5 chainId={chainId} /> : <CreateFlow />;
}
