"use client";

import { useAccount, useSwitchChain } from "wagmi";
import { CHAIN_LIST, COMING_SOON_CHAINS, type ChainId } from "@/lib/chains/registry";
import { useActiveChain } from "@/lib/chains/useActiveChain";
import { SolanaLogo, BnbLogo, ChainGlyph } from "@/components/app/ChainLogos";
import { cn } from "@/lib/cn";

// Runtime network selector for the ONE app serving BOTH live chains, plus the
// announced-but-not-yet-live networks. Each network shows its OWN logo. Live chains
// (Robinhood, Elysium) are selectable — picking one re-points every chain-scoped
// read/write via the active-chain context AND asks the wallet to switch. Solana and
// BNB Chain are shown disabled with a "live today — still building" note (they are
// in progress / non-EVM and not yet wired). Follows the .chip design-system
// primitives (CLAUDE.md UI principles).
export function NetworkPicker({ className }: { className?: string }) {
  const { activeChainId, setActiveChainId } = useActiveChain();
  const { isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();

  const pick = (id: ChainId) => {
    if (id === activeChainId) return;
    setActiveChainId(id);
    if (isConnected) void switchChainAsync({ chainId: id }).catch(() => {});
  };

  return (
    <div className={cn("flex flex-col items-end gap-1", className)}>
      <div role="group" aria-label="Network" className="flex flex-wrap items-center justify-end gap-1">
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
              <ChainGlyph label={c.name} size={14} />
              {c.name}
              {c.label && (
                <span className="ml-1 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
                  beta
                </span>
              )}
            </button>
          );
        })}

        {COMING_SOON_CHAINS.map((c) => (
          <button
            key={c.key}
            type="button"
            disabled
            aria-disabled="true"
            title={`${c.name} — ${c.note}`}
            className="chip chip-neutral cursor-not-allowed opacity-50"
          >
            {c.key === "solana" ? <SolanaLogo size={14} /> : <BnbLogo size={14} />}
            {c.name}
            <span className="ml-1 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
              soon
            </span>
          </button>
        ))}
      </div>

      {/* English note: the new networks go live today and are still being built. */}
      <p className="text-[10px] text-text-faint">
        Solana &amp; BNB Chain — going live today, still building.
      </p>
    </div>
  );
}
