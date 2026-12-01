"use client";

import { useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import {
  CHAIN_LIST,
  SOLANA_NETWORK,
  SOLANA_NETWORK_INFO,
  getChainConfig,
  type ChainId,
  type NetworkId,
} from "@/lib/chains/registry";
import { useActiveChain } from "@/lib/chains/useActiveChain";
import { useNetworkConfirm } from "@/lib/chains/useNetworkConfirm";
import { useSolanaWallet } from "@/lib/solana/useSolanaWallet";
import { ChainLogo } from "@/components/app/ChainLogo";
import { cn } from "@/lib/cn";

// Runtime network selector for the ONE app. Every network shows its own logo. The
// three EVM chains (Robinhood, Elysium, BNB) are selectable via wagmi; Solana via
// its own wallet adapter. Picking a network WHILE A WALLET IS CONNECTED drives the
// full confirmation flow (CLAUDE.md connect-parity):
//   1. wallet_switchEthereumChain → fallback wallet_addEthereumChain (the wallet
//      itself asks the user to confirm), then
//   2. a message SIGNATURE naming the chain (never a transaction, never gas).
// Reject either prompt → stay on the previous network, show "Network not switched".
// When no wallet is connected, picking just changes the UI selection (the signature
// is still required once per session before any write).
export function NetworkPicker({ className }: { className?: string }) {
  const { activeNetworkId, setActiveNetwork } = useActiveChain();
  const { isConnected, connector } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { ensureConfirmed } = useNetworkConfirm();
  const solana = useSolanaWallet();
  const [busy, setBusy] = useState<NetworkId | null>(null);
  const [msg, setMsg] = useState<string | undefined>();

  async function switchOrAdd(id: ChainId): Promise<boolean> {
    try {
      await switchChainAsync({ chainId: id });
      return true;
    } catch (switchErr) {
      try {
        const net = getChainConfig(id).chain;
        const provider = (await connector?.getProvider()) as
          | { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> }
          | undefined;
        if (!provider) throw switchErr;
        const hexId = `0x${id.toString(16)}`;
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hexId,
              chainName: net.name,
              nativeCurrency: net.nativeCurrency,
              rpcUrls: [...net.rpcUrls.default.http],
              blockExplorerUrls: [net.blockExplorers?.default.url],
            },
          ],
        });
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
        return true;
      } catch {
        return false;
      }
    }
  }

  async function pickEvm(id: ChainId) {
    if (id === activeNetworkId || busy) return;
    const prev = activeNetworkId;
    setMsg(undefined);
    setActiveNetwork(id);
    if (!isConnected) return; // UI switch only; signature required later before a write
    setBusy(id);
    try {
      const switched = await switchOrAdd(id);
      if (!switched) {
        setActiveNetwork(prev);
        setMsg("Network not switched");
        return;
      }
      const ok = await ensureConfirmed(id);
      if (!ok) {
        setActiveNetwork(prev);
        setMsg("Network not switched");
      }
    } finally {
      setBusy(null);
    }
  }

  async function pickSolana() {
    if (activeNetworkId === SOLANA_NETWORK || busy) return;
    const prev = activeNetworkId;
    setMsg(undefined);
    setActiveNetwork(SOLANA_NETWORK);
    if (!solana.connected) return; // UI switch; connect + sign happens on the create page / write
    setBusy(SOLANA_NETWORK);
    try {
      const ok = await ensureConfirmed(SOLANA_NETWORK);
      if (!ok) {
        setActiveNetwork(prev);
        setMsg("Network not switched");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={cn("flex flex-col items-end gap-1", className)}>
      <div role="group" aria-label="Network" className="flex flex-wrap items-center justify-end gap-1">
        {CHAIN_LIST.map((c) => {
          const active = c.id === activeNetworkId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => void pickEvm(c.id)}
              aria-pressed={active}
              disabled={busy !== null}
              title={c.name}
              className={cn(
                "chip disabled:opacity-60",
                active ? "chip-accent" : "chip-neutral opacity-60 hover:opacity-100",
              )}
            >
              <ChainLogo chainId={c.id} size={14} />
              {c.name}
              {c.label && (
                <span className="ml-1 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
                  {c.label}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => void pickSolana()}
          aria-pressed={activeNetworkId === SOLANA_NETWORK}
          disabled={busy !== null}
          title={SOLANA_NETWORK_INFO.name}
          className={cn(
            "chip disabled:opacity-60",
            activeNetworkId === SOLANA_NETWORK ? "chip-accent" : "chip-neutral opacity-60 hover:opacity-100",
          )}
        >
          <ChainLogo chainId={SOLANA_NETWORK} size={14} />
          {SOLANA_NETWORK_INFO.name}
          <span className="ml-1 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
            {SOLANA_NETWORK_INFO.label}
          </span>
        </button>
      </div>

      {msg ? (
        <p className="text-[10px] text-warning">{msg}</p>
      ) : (
        <p className="text-[10px] text-text-faint">BNB Chain &amp; Solana — going live today, still building.</p>
      )}
    </div>
  );
}
