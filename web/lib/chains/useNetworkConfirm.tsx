"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSignMessage } from "wagmi";
import {
  getChainConfig,
  isSupportedChainId,
  SOLANA_NETWORK,
  SOLANA_NETWORK_INFO,
  type NetworkId,
} from "./registry";
import { useSolanaWallet } from "@/lib/solana/useSolanaWallet";

// ─────────────────────────────────────────────────────────────────────────────
// NETWORK CONFIRMATION — a per-session, per-network SIGNATURE gate, applied
// uniformly to every chain (and Solana). Picking a network prompts the wallet to
// switch/add (that's the wallet's own confirmation), then this asks for a MESSAGE
// signature naming the network. Writes require the network to be confirmed once per
// session. A signature is NOT a transaction: it never sends anything on-chain and
// never costs gas (EVM personal_sign / Solana signMessage).
//
// Robinhood had no signature step before this; the same step now applies to it too,
// so the flow is identical on every network (switch/add → sign).
// ─────────────────────────────────────────────────────────────────────────────

type NetworkConfirmContextValue = {
  isConfirmed: (network: NetworkId) => boolean;
  /** Prompt the signature for a network and record it for the session. */
  confirm: (network: NetworkId) => Promise<boolean>;
  /** Confirm only if not already confirmed this session (write gate). */
  ensureConfirmed: (network: NetworkId) => Promise<boolean>;
  pending: boolean;
  error?: string;
};

const NetworkConfirmContext = createContext<NetworkConfirmContextValue | null>(null);

function networkName(network: NetworkId): string {
  if (network === SOLANA_NETWORK) return SOLANA_NETWORK_INFO.name;
  return isSupportedChainId(network) ? getChainConfig(network).name : `chain ${network}`;
}

function confirmMessage(network: NetworkId, nonce: string): string {
  const name = networkName(network);
  const idLabel = network === SOLANA_NETWORK ? "Solana" : `chain ${network}`;
  return (
    `Ballast — use ${name}\n\n` +
    `Confirm you want to use ${name} (${idLabel}).\n` +
    `This is a signature only: it does NOT send a transaction and does NOT cost gas.\n\n` +
    `Nonce: ${nonce}`
  );
}

export function NetworkConfirmProvider({ children }: { children: ReactNode }) {
  const { signMessageAsync } = useSignMessage();
  const solana = useSolanaWallet();
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // One session nonce so the message is stable within a session but not replayable
  // across sessions. Generated lazily on first confirm.
  const nonceRef = useRef<string | undefined>(undefined);

  const isConfirmed = useCallback(
    (network: NetworkId) => confirmed.has(String(network)),
    [confirmed],
  );

  const confirm = useCallback(
    async (network: NetworkId): Promise<boolean> => {
      setError(undefined);
      setPending(true);
      try {
        if (!nonceRef.current) {
          nonceRef.current = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
        }
        const message = confirmMessage(network, nonceRef.current);
        if (network === SOLANA_NETWORK) {
          if (!solana.connected) {
            setError("Connect a Solana wallet first.");
            return false;
          }
          const sig = await solana.signMessage(message);
          if (!sig) {
            setError("Network not confirmed.");
            return false;
          }
        } else {
          await signMessageAsync({ message });
        }
        setConfirmed((prev) => new Set(prev).add(String(network)));
        return true;
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        setError(/reject|denied|cancel/i.test(raw) ? "Network not confirmed." : raw.split("\n")[0]?.slice(0, 160));
        return false;
      } finally {
        setPending(false);
      }
    },
    [signMessageAsync, solana],
  );

  const ensureConfirmed = useCallback(
    async (network: NetworkId): Promise<boolean> => {
      if (confirmed.has(String(network))) return true;
      return confirm(network);
    },
    [confirmed, confirm],
  );

  const value = useMemo<NetworkConfirmContextValue>(
    () => ({ isConfirmed, confirm, ensureConfirmed, pending, error }),
    [isConfirmed, confirm, ensureConfirmed, pending, error],
  );

  return <NetworkConfirmContext.Provider value={value}>{children}</NetworkConfirmContext.Provider>;
}

export function useNetworkConfirm(): NetworkConfirmContextValue {
  const ctx = useContext(NetworkConfirmContext);
  if (ctx) return ctx;
  return {
    isConfirmed: () => false,
    confirm: async () => false,
    ensureConfirmed: async () => true,
    pending: false,
  };
}
