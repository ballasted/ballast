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
  type ChainConfig,
  type ChainId,
} from "./registry";

// ─────────────────────────────────────────────────────────────────────────────
// RUNTIME ACTIVE-CHAIN CONTEXT — the single source of the chain the user has
// SELECTED in the one-app/two-chains build (network picker). New multi-chain
// surfaces read THIS (never the build-time `isElysium`/`activeChain` constants),
// so a runtime switch re-points their reads/writes without a rebuild.
//
// Default is DEFAULT_CHAIN_ID (4663, Robinhood) — with no selection and no wallet
// this behaves exactly like the legacy single-chain build, so the Robinhood
// experience is unchanged. The pick is:
//   • persisted to localStorage so it survives a reload, and
//   • kept in sync with the connected wallet — if the wallet moves to a supported
//     chain, the app follows it (and the picker, below, asks the wallet to switch
//     when the user picks, so the two always converge).
// ─────────────────────────────────────────────────────────────────────────────

const STORAGE_KEY = "ballast.activeChain";

type ActiveChainContextValue = {
  activeChainId: ChainId;
  setActiveChainId: (id: ChainId) => void;
};

const ActiveChainContext = createContext<ActiveChainContextValue | null>(null);

function readStored(): ChainId | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    return isSupportedChainId(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

function persist(id: ChainId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(id));
  } catch {
    // Private-mode / storage-disabled: the pick just doesn't survive a reload.
  }
}

export function ActiveChainProvider({ children }: { children: ReactNode }) {
  // Start from the default on BOTH server and first client render so hydration
  // matches; the stored pick is adopted in an effect (client-only) right after.
  const [activeChainId, setChainState] = useState<ChainId>(DEFAULT_CHAIN_ID);

  // Adopt the persisted pick once, on the client, after mount.
  useEffect(() => {
    const stored = readStored();
    if (stored && stored !== activeChainId) setChainState(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the connected wallet, but ONLY when the wallet's chain actually
  // CHANGES (e.g. the user switches network in MetaMask) — not merely whenever it
  // differs from the selection. Reacting to divergence would fight an explicit
  // pick: picking Elysium while the wallet is still on Robinhood would be instantly
  // reverted back to Robinhood. Tracking the previous wallet chain means a user
  // pick stands until the wallet itself moves.
  const { chainId: walletChainId, isConnected } = useAccount();
  const prevWalletChainId = useRef<number | undefined>(undefined);
  useEffect(() => {
    const prev = prevWalletChainId.current;
    prevWalletChainId.current = walletChainId;
    if (
      isConnected &&
      walletChainId !== undefined &&
      walletChainId !== prev &&
      isSupportedChainId(walletChainId)
    ) {
      setChainState(walletChainId);
      persist(walletChainId);
    }
  }, [isConnected, walletChainId]);

  const setActiveChainId = useCallback((id: ChainId) => {
    setChainState(id);
    persist(id);
  }, []);

  const value = useMemo(
    () => ({ activeChainId, setActiveChainId }),
    [activeChainId, setActiveChainId],
  );

  return createElement(ActiveChainContext.Provider, { value }, children);
}

/** The selected chain id + a setter. Falls back to the default outside a
 *  provider so a stray call never throws (e.g. a component rendered in a test). */
export function useActiveChain(): ActiveChainContextValue {
  const ctx = useContext(ActiveChainContext);
  if (ctx) return ctx;
  return { activeChainId: DEFAULT_CHAIN_ID, setActiveChainId: () => {} };
}

/** Just the selected chain id. */
export function useActiveChainId(): ChainId {
  return useActiveChain().activeChainId;
}

/** The full ChainConfig for the selected chain. New surfaces read addresses,
 *  fee model, features, swap encoding, etc. from HERE. */
export function useChainConfig(): ChainConfig {
  return getChainConfig(useActiveChainId());
}
