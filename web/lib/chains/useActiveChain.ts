"use client";

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAccount } from "wagmi";
import {
  DEFAULT_CHAIN_ID,
  getChainConfig,
  isSupportedChainId,
  SOLANA_NETWORK,
  type ChainConfig,
  type ChainId,
  type NetworkId,
} from "./registry";

// ─────────────────────────────────────────────────────────────────────────────
// RUNTIME ACTIVE-NETWORK CONTEXT — the single source of the network the user has
// SELECTED (picker). A network is either an EVM chain id (4663 / 99901 / 56) or the
// non-EVM Solana network ("solana"). New multi-chain surfaces read THIS, never the
// build-time constants, so a runtime switch re-points their reads/writes.
//
//   • `activeNetworkId` — the full selection (EVM id | "solana").
//   • `activeChainId`   — the EVM chain for wagmi reads/writes. When Solana is
//     selected there is no EVM chain, so this stays on the LAST EVM chain picked
//     (default 4663) — EVM surfaces (Discover/Portfolio) keep working while the
//     create page reads `activeNetworkId` to render the Solana (disabled) state.
//
// Default is 4663 (Robinhood) — with no selection and no wallet this behaves like
// the single-chain build. The pick persists to localStorage and follows the
// connected EVM wallet (only while an EVM network is selected).
// ─────────────────────────────────────────────────────────────────────────────

const STORAGE_KEY = "ballast.activeNetwork";

type ActiveChainContextValue = {
  activeNetworkId: NetworkId;
  /** The EVM chain for wagmi (last EVM pick while Solana is selected). */
  activeChainId: ChainId;
  isSolana: boolean;
  setActiveNetwork: (id: NetworkId) => void;
  /** Convenience for EVM-only callers. */
  setActiveChainId: (id: ChainId) => void;
};

const ActiveChainContext = createContext<ActiveChainContextValue | null>(null);

function readStored(): NetworkId | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    if (raw === SOLANA_NETWORK) return SOLANA_NETWORK;
    const n = Number(raw);
    return isSupportedChainId(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

function persist(id: NetworkId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(id));
  } catch {
    // Private-mode / storage-disabled: the pick just doesn't survive a reload.
  }
}

export function ActiveChainProvider({ children }: { children: ReactNode }) {
  const [activeNetworkId, setNetworkState] = useState<NetworkId>(DEFAULT_CHAIN_ID);
  // The last EVM chain picked — what wagmi reads while Solana is selected.
  const [lastEvmChainId, setLastEvm] = useState<ChainId>(DEFAULT_CHAIN_ID);

  // Adopt the persisted pick once, on the client, after mount.
  useEffect(() => {
    const stored = readStored();
    if (stored !== undefined && stored !== activeNetworkId) {
      setNetworkState(stored);
      if (stored !== SOLANA_NETWORK) setLastEvm(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the connected EVM wallet when its chain actually CHANGES — but only while
  // an EVM network is selected (never yank the user off a deliberate Solana pick).
  const { chainId: walletChainId, isConnected } = useAccount();
  const prevWalletChainId = useRef<number | undefined>(undefined);
  useEffect(() => {
    const prev = prevWalletChainId.current;
    prevWalletChainId.current = walletChainId;
    if (
      activeNetworkId !== SOLANA_NETWORK &&
      isConnected &&
      walletChainId !== undefined &&
      walletChainId !== prev &&
      isSupportedChainId(walletChainId)
    ) {
      setNetworkState(walletChainId);
      setLastEvm(walletChainId);
      persist(walletChainId);
    }
  }, [isConnected, walletChainId, activeNetworkId]);

  const setActiveNetwork = useCallback((id: NetworkId) => {
    setNetworkState(id);
    if (id !== SOLANA_NETWORK) setLastEvm(id);
    persist(id);
  }, []);

  const setActiveChainId = useCallback((id: ChainId) => setActiveNetwork(id), [setActiveNetwork]);

  const value = useMemo<ActiveChainContextValue>(
    () => ({
      activeNetworkId,
      activeChainId: activeNetworkId === SOLANA_NETWORK ? lastEvmChainId : activeNetworkId,
      isSolana: activeNetworkId === SOLANA_NETWORK,
      setActiveNetwork,
      setActiveChainId,
    }),
    [activeNetworkId, lastEvmChainId, setActiveNetwork, setActiveChainId],
  );

  return createElement(ActiveChainContext.Provider, { value }, children);
}

const FALLBACK: ActiveChainContextValue = {
  activeNetworkId: DEFAULT_CHAIN_ID,
  activeChainId: DEFAULT_CHAIN_ID,
  isSolana: false,
  setActiveNetwork: () => {},
  setActiveChainId: () => {},
};

/** The selected network + setters. Falls back to the default outside a provider. */
export function useActiveChain(): ActiveChainContextValue {
  return useContext(ActiveChainContext) ?? FALLBACK;
}

/** The selected network id (EVM id or "solana"). */
export function useActiveNetworkId(): NetworkId {
  return useActiveChain().activeNetworkId;
}

/** Just the EVM chain id (for wagmi reads). */
export function useActiveChainId(): ChainId {
  return useActiveChain().activeChainId;
}

/** The full ChainConfig for the selected EVM chain. */
export function useChainConfig(): ChainConfig {
  return getChainConfig(useActiveChainId());
}
