"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

// ─────────────────────────────────────────────────────────────────────────────
// SOLANA WALLET ADAPTER — a minimal, dependency-free connector for Phantom and
// Solflare, living ALONGSIDE wagmi (Solana is non-EVM, so wagmi can't manage it).
// It only connects and signs MESSAGES — never sends a transaction, never costs gas
// — because the Solana launch program / Meteora integration isn't built yet.
//
// Both wallets inject a provider: Phantom at window.solana (isPhantom), Solflare at
// window.solflare. Each exposes connect() → { publicKey } and
// signMessage(Uint8Array, "utf8") → { signature }.
// ─────────────────────────────────────────────────────────────────────────────

type SolProvider = {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toString(): string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: { toString(): string } }>;
  disconnect: () => Promise<void>;
  signMessage: (message: Uint8Array, display?: string) => Promise<{ signature: Uint8Array }>;
};

type SolWindow = Window & { solana?: SolProvider; solflare?: SolProvider };

export type SolanaWalletName = "Phantom" | "Solflare";

function getProvider(name: SolanaWalletName): SolProvider | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as SolWindow;
  if (name === "Phantom") return w.solana?.isPhantom ? w.solana : undefined;
  if (name === "Solflare") return w.solflare?.isSolflare ? w.solflare : w.solflare;
  return undefined;
}

export function detectSolanaWallets(): SolanaWalletName[] {
  const out: SolanaWalletName[] = [];
  if (getProvider("Phantom")) out.push("Phantom");
  if (getProvider("Solflare")) out.push("Solflare");
  return out;
}

type SolanaWalletContextValue = {
  available: SolanaWalletName[];
  connected: boolean;
  connecting: boolean;
  publicKey?: string;
  walletName?: SolanaWalletName;
  error?: string;
  connect: (name: SolanaWalletName) => Promise<void>;
  disconnect: () => Promise<void>;
  /** Sign a UTF-8 message (confirmation only — never a transaction). */
  signMessage: (message: string) => Promise<string | undefined>;
};

const SolanaWalletContext = createContext<SolanaWalletContextValue | null>(null);

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return typeof btoa !== "undefined" ? btoa(bin) : bin;
}

export function SolanaWalletProvider({ children }: { children: ReactNode }) {
  const [available, setAvailable] = useState<SolanaWalletName[]>([]);
  const [walletName, setWalletName] = useState<SolanaWalletName | undefined>();
  const [publicKey, setPublicKey] = useState<string | undefined>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Detect injected wallets after mount (and shortly after, since extensions inject
  // asynchronously). Never throws if none are present.
  useEffect(() => {
    const scan = () => setAvailable(detectSolanaWallets());
    scan();
    const t = setTimeout(scan, 800);
    return () => clearTimeout(t);
  }, []);

  const connect = useCallback(async (name: SolanaWalletName) => {
    setError(undefined);
    const provider = getProvider(name);
    if (!provider) {
      setError(`${name} not found — install the ${name} extension.`);
      return;
    }
    setConnecting(true);
    try {
      const res = await provider.connect();
      setWalletName(name);
      setPublicKey(res.publicKey.toString());
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      setError(/reject|denied/i.test(raw) ? "You declined the connection." : raw.slice(0, 160));
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    if (!walletName) return;
    try {
      await getProvider(walletName)?.disconnect();
    } catch {
      /* ignore */
    }
    setWalletName(undefined);
    setPublicKey(undefined);
  }, [walletName]);

  const signMessage = useCallback(
    async (message: string): Promise<string | undefined> => {
      if (!walletName) return undefined;
      const provider = getProvider(walletName);
      if (!provider) return undefined;
      const bytes = new TextEncoder().encode(message);
      const { signature } = await provider.signMessage(bytes, "utf8");
      return toBase64(signature);
    },
    [walletName],
  );

  const value = useMemo<SolanaWalletContextValue>(
    () => ({
      available,
      connected: Boolean(publicKey),
      connecting,
      publicKey,
      walletName,
      error,
      connect,
      disconnect,
      signMessage,
    }),
    [available, publicKey, connecting, walletName, error, connect, disconnect, signMessage],
  );

  return <SolanaWalletContext.Provider value={value}>{children}</SolanaWalletContext.Provider>;
}

export function useSolanaWallet(): SolanaWalletContextValue {
  const ctx = useContext(SolanaWalletContext);
  if (ctx) return ctx;
  return {
    available: [],
    connected: false,
    connecting: false,
    connect: async () => {},
    disconnect: async () => {},
    signMessage: async () => undefined,
  };
}
