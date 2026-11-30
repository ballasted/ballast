"use client";

import { useAccount, useSwitchChain } from "wagmi";
import { CHAIN_LIST, type ChainId } from "@/lib/chains/registry";
import { useActiveChain } from "@/lib/chains/useActiveChain";
import { cn } from "@/lib/cn";

// Runtime network selector for the ONE app serving BOTH chains. A compact,
// wordless segmented control (two chips): the selected chain is highlighted, the
// Elysium chip carries a "beta" tag. Picking a chain re-points every chain-scoped
// read/write via the active-chain context AND asks the connected wallet to switch
// so a signature targets the right chain. Follows the design-system .chip
// primitives — no prose (CLAUDE.md UI principles).
export function NetworkPicker({ className }: { className?: string }) {
  const { activeChainId, setActiveChainId } = useActiveChain();
  const { isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();

  const pick = (id: ChainId) => {
    if (id === activeChainId) return;
    setActiveChainId(id);
    // Ask the wallet to move too; swallow a rejection — the guard banner then
    // prompts the switch, and reads already follow the selection regardless.
    if (isConnected) void switchChainAsync({ chainId: id }).catch(() => {});
  };

  return (
    <div
      role="group"
      aria-label="Network"
      className={cn(
        "inline-flex items-center gap-1 rounded-input border border-hairline bg-bg-elevated p-0.5",
        className,
      )}
    >
      {CHAIN_LIST.map((c) => {
        const active = c.id === activeChainId;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => pick(c.id)}
            aria-pressed={active}
            title={c.name}
            className={cn(
              "chip",
              active ? "chip-accent" : "chip-neutral opacity-60 hover:opacity-100",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                active ? "bg-green" : "bg-text-faint",
              )}
              aria-hidden
            />
            {c.name}
            {c.label && (
              <span className="ml-1 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
                beta
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
