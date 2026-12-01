"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { parseUnits, formatUnits, type Address } from "viem";
import { useAccount, useConnect, useReadContract } from "wagmi";
import { appKitEnabled } from "@/lib/wagmi";
import { useTelegramMainButton, useTelegramBackButton } from "@/lib/tg/miniapp";
import { useAssets, type AllowedAsset } from "@/hooks/useAssets";
import { useQuoteAssets } from "@/hooks/useQuoteAssets";
import { useLaunchRunner, type LaunchParams } from "@/hooks/useLaunchRunner";
import { useLaunchRunnerV5, type LaunchParamsV5 } from "@/hooks/useLaunchRunnerV5";
import { useFeeRouterLaunchRunner, type FeeSplitBps } from "@/hooks/useFeeRouterLaunchRunner";
import { createChainInfo, type CreateChainInfo } from "@/lib/create/capabilities";
import { useOpeningValuation } from "@/hooks/useOpeningValuation";
import { formatOpeningFdv, formatOpeningUsd, type OpeningValuation } from "@/lib/create/openingValuation";
import {
  ROBINHOOD_CHAIN_ID,
  ELYSIUM_CHAIN_ID,
  getChainConfig,
  tokenHref,
  type NetworkId,
} from "@/lib/chains/registry";
import { useNetworkConfirm } from "@/lib/chains/useNetworkConfirm";
import { Gen5FeeSection, NotOnThisChain, type Gen5Split } from "@/components/app/create/Gen5FeeSection";
import { ChainLogo } from "@/components/app/ChainLogo";
import { useNetworkGuard } from "@/hooks/useNetworkGuard";
import { useFeeSplit } from "@/hooks/useFeeSplit";
import { FeesSection } from "@/components/app/create/FeesSection";
import { AiSuggestPanel } from "@/components/app/create/AiSuggestPanel";
import { LaunchTemplates } from "@/components/app/create/LaunchTemplates";
import { ShareOnX } from "@/components/app/ShareOnX";
import { useOpeningFdv } from "@/hooks/useOpeningFdv";
import { useNow } from "@/hooks/useNow";
import { ConnectButton } from "@/components/app/ConnectButton";
import { WalletBalance } from "@/components/app/WalletBalance";
import { ActingAs } from "@/components/app/ActingAs";
import { AssetDisc } from "@/components/app/AssetDisc";
import type { AssetIdentity } from "@/lib/assetIdentity";
import { MotionSection } from "@/components/app/MotionSection";
import { PairingScroller, HorizontalScroller, type PairingItem } from "@/components/PairingScroller";
import { ETH_ROUTE_TICKERS } from "@/lib/pairingAssets";
import { erc20Abi } from "@/lib/abis";
import {
  isFactoryConfigured,
  isFeeRouterFactoryConfigured,
  isFeeRouterV2Active,
  isRamsesEnabled,
  isBasketEnabled,
  FACTORY_ADDRESS,
  TOTAL_SUPPLY,
  WETH_ADDRESS,
} from "@/lib/contracts";
import { effectiveSplitParts, type RouterSplitBps } from "@/lib/feeRouter";
import { formatBackingPerToken, formatTokenAmount, formatUsd, shortAddress } from "@/lib/format";
import { classifyFreshness, nextOpenSec, formatEt, isMarketOpenAt, type Freshness } from "@/lib/marketHours";
import { CATEGORIES, type Category } from "@/lib/metadata";
import { activeChain } from "@/lib/chain";
import { cn } from "@/lib/cn";
import type { QuoteAssetCandidate } from "@/hooks/useQuoteAssets";

// Opening FDV's fixed 1B-token supply, as a plain number (mirrors
// useOpeningFdv's own SUPPLY_WHOLE) — used only to turn a USD FDV into an
// implied per-token price in a picked stock quote asset's own units.
const SUPPLY_WHOLE = 1_000_000_000;
import {
  pinFile,
  pinJson,
  resizeImage,
  isAcceptedImage,
  ipfsToGateway,
  MAX_UPLOAD_BYTES,
} from "@/lib/ipfs";

const CHAIN_ID = activeChain.id;

// Open the reown AppKit wallet picker — dynamically imported so the modal chunk
// stays out of the initial bundle. Same path ConnectButton uses. In the Telegram
// webview this opens WalletConnect, which deep-links out to the user's external
// wallet app and back; it needs NEXT_PUBLIC_REOWN_PROJECT_ID set (read by name in
// lib/wagmi.ts). When no project id is configured, appKitEnabled is false and the
// caller falls back to an injected connector instead.
async function openWalletModal() {
  const { modal } = await import("@/lib/appkit");
  modal?.open();
}

const NOTICE_OPTIONS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
] as const;

const NAME_MAX = 32;
const SYMBOL_MAX = 10;
const DESC_MAX = 256;

// backing per token (1e18 USD), mirroring the contract's BackingMath:
//   usd1e18       = amountRaw * price * 1e18 / (10^priceDec * 10^assetDec)
//   perToken1e18  = usd1e18 * 1e18 / TOTAL_SUPPLY
function backingPreview(amountRaw: bigint, a: AllowedAsset): { usd: bigint; perToken: bigint } | null {
  if (a.price === undefined || a.priceDecimals === undefined || a.decimals === undefined) return null;
  const usd = (amountRaw * a.price * 10n ** 18n) / (10n ** BigInt(a.priceDecimals) * 10n ** BigInt(a.decimals));
  const perToken = (usd * 10n ** 18n) / TOTAL_SUPPLY;
  return { usd, perToken };
}

// Freshness for an asset, computing the REAL per-asset out-of-bound flag
// (age > staleAfter) so a genuinely dead feed reads stale while a merely quiet one
// reads live. Shared by the gate, the preview, and the asset picker so they never
// disagree.
function freshnessOf(a: AllowedAsset, now: number): Freshness | undefined {
  if (a.updatedAt === undefined || now <= 0) return undefined;
  const beyondBound = a.staleAfter !== undefined && now - Number(a.updatedAt) > Number(a.staleAfter);
  return classifyFreshness(Number(a.updatedAt), a.marketHours, beyondBound, now);
}

// AllowedAsset entries come straight from useAssets() (AssetRegistry, read live)
// — recognized BY CONSTRUCTION, no separate address check needed here.
function identityFor(a: AllowedAsset): AssetIdentity {
  return { status: "recognized", symbol: a.symbol ?? "" };
}

// Whole-number-friendly age: "42m", "10.8h", "3.1d". For the last-published line.
function fmtPublishedAge(sec: number): string {
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}h`;
  return `${(sec / 86400).toFixed(1)}d`;
}

// Opening-valuation display. The WETH figure is the real one (read live); the USD is
// its equivalent at the current ETH price and is explicitly approximate, because it
// moves with ETH (the pool is priced in WETH, not dollars).
function fmtEthFdv(n: number | undefined): string {
  return n !== undefined ? `≈ ${n.toFixed(2)} ETH` : "≈ 1 ETH";
}
function fmtUsdApprox(n: number | undefined): string | undefined {
  if (n === undefined) return undefined;
  return `~${Intl.NumberFormat("en", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n)}`;
}

// Strip any leading @ or platform prefix so we store a bare handle.
function cleanHandle(v: string): string {
  return v
    .trim()
    .replace(/^@/, "")
    .replace(/^(https?:\/\/)?(www\.)?(x\.com\/|twitter\.com\/|t\.me\/)?/i, "")
    .replace(/\/+$/, "");
}

// Validate an OPTIONAL social handle. Empty = valid (the fields are optional and
// never block on emptiness). Non-empty must resolve to a real handle so we never
// store a broken "t.me/<garbage>" that renders as a dead link on the token page.
// Telegram: a username (5–32 chars, letter-led, [A-Za-z0-9_]) OR an invite link
// (+hash / joinchat/hash). Accepts a pasted full URL too — cleanHandle strips it.
function isValidTelegram(v: string): boolean {
  if (!v.trim()) return true;
  const h = cleanHandle(v);
  return (
    /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(h) ||
    /^\+[A-Za-z0-9_-]{10,}$/.test(h) ||
    /^joinchat\/[A-Za-z0-9_-]+$/.test(h)
  );
}
// X handle: 1–15 of [A-Za-z0-9_].
function isValidX(v: string): boolean {
  if (!v.trim()) return true;
  return /^[A-Za-z0-9_]{1,15}$/.test(cleanHandle(v));
}

// Website is stored with an explicit https:// scheme (the field prefix), so a
// pasted scheme is stripped before validating/storing. Empty = valid (optional);
// non-empty must parse as an https URL with a real host, so we never pin a dead
// "https://" or an http link.
function normalizeWebsite(v: string): string {
  return v.trim().replace(/^https?:\/\//i, "").replace(/^\/+/, "");
}
function isValidWebsite(v: string): boolean {
  if (!v.trim()) return true;
  try {
    const u = new URL(`https://${normalizeWebsite(v)}`);
    return u.protocol === "https:" && u.hostname.length >= 3 && u.hostname.includes(".");
  } catch {
    return false;
  }
}

// The single-page create flow (spec Phase 2). The three-step wizard is gone: the
// live backing-per-token figure must move as the user types a treasury amount, and
// that only works with the form and its preview on one screen at once.
export function CreateFlow({
  miniApp = false,
  networkId = ROBINHOOD_CHAIN_ID,
}: { miniApp?: boolean; networkId?: NetworkId } = {}) {
  // Per-network capabilities + launch target. Robinhood (the default) keeps every
  // gen-4 capability, so a no-props render is byte-identical to the original form.
  const info = createChainInfo(networkId);
  const cap = info.capabilities;
  const gen5 = info.gen5;

  // Project
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [category, setCategory] = useState<Category>("Index");
  const [description, setDescription] = useState("");
  const [logoUri, setLogoUri] = useState(""); // ipfs://CID (uploaded) or manual URL
  const [website, setWebsite] = useState("");
  const [xHandle, setXHandle] = useState("");
  const [tgHandle, setTgHandle] = useState("");

  // Treasury
  const [mode, setMode] = useState<"ballast" | "none">("ballast");
  const [assetAddr, setAssetAddr] = useState<Address | "">("");
  const [amount, setAmount] = useState("");
  const [noticeDays, setNoticeDays] = useState<7 | 30 | 90>(30);
  const [advanced, setAdvanced] = useState(false);
  const [quoteAssets, setQuoteAssets] = useState<Address[]>([]);
  // Fee Router split — default 100% creator (unchanged current behavior; only a
  // non-default split routes the launch through FeeRouterFactory). Separate
  // from `feeSplit` below, which is the platform's own swap-fee split display.
  const [routerSplit, setRouterSplit] = useState<FeeSplitBps>({
    creatorBps: 10000,
    treasuryBps: 0,
    buybackBps: 0,
    parentBurnBps: 0,
    rewardsBps: 0,
  });
  const routerIsDefault =
    routerSplit.creatorBps === 10000 &&
    routerSplit.treasuryBps === 0 &&
    routerSplit.buybackBps === 0 &&
    routerSplit.parentBurnBps === 0 &&
    routerSplit.rewardsBps === 0 &&
    !routerSplit.parent;

  // Submit lifecycle
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [pinError, setPinError] = useState<string | undefined>();
  const [launchParams, setLaunchParams] = useState<LaunchParams | null>(null);
  const [v5Params, setV5Params] = useState<LaunchParamsV5 | null>(null);

  // Gen-5 fee (creator-picked, fixed forever) + FeeRouterV5 3-bucket split. Only
  // used on chains with the `creatorFee` capability (Elysium); inert elsewhere.
  const [creatorFeePct, setCreatorFeePct] = useState(1);
  const [v5Split, setV5Split] = useState<Gen5Split>({ creatorPct: 100, buybackPct: 0, rewardsPct: 0 });

  const now = useNow();
  const { address: account } = useAccount();
  const { connect, connectors } = useConnect();
  const { wrongNetwork, switchToRobinhood, isSwitching, targetChainName } = useNetworkGuard();
  const { ensureConfirmed } = useNetworkConfirm();
  const { assets, isConfigured: registryReady, isLoading: assetsLoading, isError: assetsError, hasAssets } = useAssets();
  const {
    options: quoteOptions,
    candidates: quoteCandidates,
    maxQuoteAssets,
    isConfigured: quoteAssetsReady,
    isLoading: quoteAssetsLoading,
  } = useQuoteAssets();
  const { split: feeSplit, isLoading: feeLoading, configured: feeConfigured } = useFeeSplit();
  const openFdv = useOpeningFdv();
  // Real per-chain opening valuation for non-Robinhood chains (Elysium reads its
  // factory's openingTickWhype live → "≈ 27 HYPE"). DISPLAY ONLY — never gates launch.
  const opening = useOpeningValuation(info);
  const runner = useLaunchRunner();
  const feeRouterRunner = useFeeRouterLaunchRunner();
  // Gen-5 runner (Elysium/BNB factory). Called unconditionally (hook rules); for
  // Solana there is no EVM runner, so it's keyed to Elysium and simply never run.
  const runnerV5 = useLaunchRunnerV5(info.isSolana ? ELYSIUM_CHAIN_ID : info.chainId);
  const activeRunner = gen5 ? runnerV5 : routerIsDefault ? runner : feeRouterRunner;

  // Default to WETH the moment it's available — a launch always needs at
  // least one quote asset, and WETH is the one every launch can use.
  useEffect(() => {
    if (quoteAssets.length === 0 && quoteOptions.length > 0) {
      const weth = quoteOptions.find((o) => o.isWeth);
      setQuoteAssets(weth ? [weth.address] : [quoteOptions[0]!.address]);
    }
  }, [quoteOptions, quoteAssets.length]);

  // Fallback while the live MAX_QUOTE_ASSETS() read hasn't resolved yet — kept
  // in sync with the contract's own permanent value (BallastFactory.sol), 2,
  // not used once the live read lands (maxQuoteAssets ?? this).
  const maxQuotes = maxQuoteAssets ?? 2;
  function toggleQuoteAsset(addr: Address) {
    setQuoteAssets((prev) => {
      if (prev.includes(addr)) {
        // Never let the last one be deselected — a launch needs >=1.
        return prev.length <= 1 ? prev : prev.filter((a) => a !== addr);
      }
      if (prev.length >= maxQuotes) return prev;
      return [...prev, addr];
    });
  }

  const selected = assets.find((a) => a.address === assetAddr);
  // A backed launch needs the treasury capability; off-chain it's always unbacked.
  const backed = cap.treasuryBacking && mode === "ballast";
  const symbolClean = symbol.trim().toUpperCase().slice(0, SYMBOL_MAX);

  // Creator's balance of the selected asset — powers the Max button.
  const balRes = useReadContract({
    address: selected?.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: account ? [account] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: Boolean(selected && account) },
  });
  const balance = balRes.data as bigint | undefined;

  const amountRaw = useMemo(() => {
    if (!selected?.decimals || !amount) return 0n;
    try {
      return parseUnits(amount, selected.decimals);
    } catch {
      return 0n;
    }
  }, [amount, selected?.decimals]);

  const preview = selected && amountRaw > 0n ? backingPreview(amountRaw, selected) : null;

  // Market-hours classification — same classifier the display path uses, so the
  // gate and the UI can never disagree (spec 2.3).
  const freshness = selected ? freshnessOf(selected, now) : undefined;
  // The gate is MARKET HOURS: a backed launch prices P0 off a live feed, and the
  // feed only rests when the market is closed. We additionally block a genuinely
  // stale feed (past its outer bound during open hours — a broken feed), so a
  // creator never signs into a graduate() revert. A merely QUIET open-market feed
  // is live and does NOT block.
  const marketOpen = now > 0 ? isMarketOpenAt(now) : true;
  const feedBlocked = backed && Boolean(selected) && (!marketOpen || freshness?.tier === "stale");
  const nextOpen = now > 0 ? nextOpenSec(now) : null;
  // Real last-published age, shown as information (not a block) while the market is
  // open — a quiet feed is current, and saying so beats an unexplained silence.
  const lastPublishedAgeSec =
    selected?.updatedAt !== undefined && now > 0 ? Math.max(0, now - Number(selected.updatedAt)) : undefined;

  const belowMin = Boolean(selected && amountRaw > 0n && amountRaw < selected.minDeposit);
  const overBalance = Boolean(balance !== undefined && amountRaw > balance);
  const hasLink = /(https?:\/\/|www\.)/i.test(description);
  const tgValid = isValidTelegram(tgHandle);
  const xValid = isValidX(xHandle);
  const websiteValid = isValidWebsite(website);

  const projectValid =
    Boolean(name.trim()) && Boolean(symbolClean) && Boolean(description.trim()) && !hasLink && tgValid && xValid && websiteValid;
  const treasuryValid = backed
    ? Boolean(selected) && amountRaw > 0n && !belowMin && !overBalance && !feedBlocked
    : true;
  const quoteAssetsValid = quoteAssets.length > 0;
  const routerSplitValid =
    routerSplit.creatorBps + routerSplit.treasuryBps + routerSplit.buybackBps + routerSplit.parentBurnBps + routerSplit.rewardsBps === 10000 &&
    // The parentBurn bucket is meaningless without a parent to burn.
    (routerSplit.parentBurnBps === 0 || Boolean(routerSplit.parent));
  // Gen-5 validity: creator fee 1–10% + the 3-bucket split summing to 100.
  const v5Valid =
    creatorFeePct >= 1 &&
    creatorFeePct <= 10 &&
    v5Split.creatorPct + v5Split.buybackPct + v5Split.rewardsPct === 100;
  const formValid =
    projectValid && (gen5 ? v5Valid : treasuryValid && quoteAssetsValid && routerSplitValid);

  function openConfirm() {
    setPinError(undefined);
    setConfirmOpen(true);
  }

  async function confirmAndLaunch() {
    setConfirmOpen(false);
    setPinError(undefined);
    // Per-session, per-network SIGNATURE gate before any write (connect-parity).
    // A signature is not a transaction and costs no gas. Reject → abort, no launch.
    // Surface a message rather than returning silently — a silent abort looks exactly
    // like "can't confirm a launch" to the user.
    const confirmed = await ensureConfirmed(info.networkId);
    if (!confirmed) {
      setPinError(`Confirm ${info.name} in your wallet to launch (a free signature, no gas). Tap launch to try again.`);
      return;
    }
    setPinning(true);
    try {
      const metadataURI = await pinJson({
        name: name.trim(),
        symbol: symbolClean,
        description: description.trim(),
        category,
        logo: logoUri.trim() || undefined,
        // Store nothing (not "") for an empty OR malformed field — JSON.stringify
        // drops undefined keys, so a dead link can never be pinned or rendered.
        website: website.trim() && websiteValid ? `https://${normalizeWebsite(website)}` : undefined,
        x: xHandle.trim() && xValid ? `x.com/${cleanHandle(xHandle)}` : undefined,
        telegram: tgHandle.trim() && tgValid ? `t.me/${cleanHandle(tgHandle)}` : undefined,
      });
      setPinning(false);

      // ── Gen-5 (Elysium/BNB) adapter: map the shared form onto FactoryV5. No
      //    treasury/deposit/notice; the pair is the chain's wrapped-native (WHYPE). ──
      if (gen5) {
        const quoteAsset = getChainConfig(info.chainId).addresses.wrappedNative;
        if (!quoteAsset) throw new Error("Quote asset (WHYPE) not configured on this chain.");
        const p: LaunchParamsV5 = {
          name: name.trim(),
          symbol: symbolClean,
          metadataURI,
          swapFeeBps: creatorFeePct * 100,
          quoteAsset,
          creatorBps: v5Split.creatorPct * 100,
          buybackBps: v5Split.buybackPct * 100,
          rewardsBps: v5Split.rewardsPct * 100,
        };
        setV5Params(p);
        runnerV5.run(p);
        return;
      }

      // ── Gen-4 (Robinhood) adapter: unchanged — the exact original calls. ──
      const params: LaunchParams = {
        name: name.trim(),
        symbol: symbolClean,
        noticePeriod: BigInt(noticeDays) * 86400n,
        metadataURI,
        deposit: backed && selected ? { asset: selected.address, amount: amountRaw } : undefined,
        quoteAssets,
      };
      setLaunchParams(params);
      if (routerIsDefault) {
        runner.run(params);
      } else {
        feeRouterRunner.run(params, routerSplit);
      }
    } catch (e) {
      setPinning(false);
      setPinError(e instanceof Error ? e.message : "Could not pin project metadata to IPFS.");
    }
  }

  // Re-run from where we left off, reusing the already-pinned metadata. Safe to
  // call after an error or a lost step: the runner prechecks each step on-chain.
  function resumeLaunch() {
    if (gen5) {
      if (v5Params) runnerV5.run(v5Params);
      return;
    }
    if (!launchParams) return;
    if (routerIsDefault) {
      runner.run(launchParams);
    } else {
      feeRouterRunner.run(launchParams, routerSplit);
    }
  }

  if (!isFactoryConfigured) {
    return (
      <Notice title="Not configured yet">
        Factory isn&apos;t deployed here. Set NEXT_PUBLIC_FACTORY_ADDRESS after deploy to enable launching.
      </Notice>
    );
  }

  // Terminal + in-progress states take over the whole view. Once either runner
  // has started, routerIsDefault stays stable (the Fees section isn't rendered
  // mid-flow), so activeRunner keeps pointing at the one actually running.
  if (activeRunner.result) {
    return (
      <SuccessCard
        token={activeRunner.result.token}
        symbol={symbolClean}
        logoUri={logoUri}
        networkId={info.networkId}
      />
    );
  }
  const running = pinning || activeRunner.steps.length > 0;
  if (running) {
    return (
      <LaunchProgress
        symbol={symbolClean}
        pinning={pinning}
        steps={activeRunner.steps}
        isRunning={activeRunner.isRunning}
        launched={activeRunner.launched}
        networkId={info.networkId}
        onResume={resumeLaunch}
      />
    );
  }

  return (
    <>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* ── LEFT: form ──────────────────────────────────────────────── */}
        <MotionSection className="min-w-0 space-y-5 pb-16 lg:pb-0">
          <AiSuggestPanel
            form={{ name, symbol, category, description }}
            wallet={account}
            onApplyName={(v) => setName(v.slice(0, NAME_MAX))}
            onApplyTicker={(v) => setSymbol(v.slice(0, SYMBOL_MAX))}
            onApplyDescription={(v) => setDescription(v.slice(0, DESC_MAX))}
            onApplyNoticeDays={(d) => setNoticeDays(d)}
            onApplyFeeSplit={(bps) =>
              setRouterSplit((prev) => ({ ...prev, ...bps, parentBurnBps: 0, parent: undefined }))
            }
          />
          {/* Template cards pair against stock/RWA assets (NVDA, SGOV, …) and set a
              gen-4 treasury + fee split — all Robinhood-only. Hidden on chains
              without that capability rather than offering a launch they can't take. */}
          {cap.stockPairs && (
            <LaunchTemplates
              assets={assets}
              quoteOptions={quoteOptions}
              feeRouterActive={isFeeRouterFactoryConfigured}
              feeRouterV2Active={isFeeRouterV2Active}
              setQuoteAssets={setQuoteAssets}
              setMode={setMode}
              setAssetAddr={setAssetAddr}
              setNoticeDays={setNoticeDays}
              setRouterSplit={setRouterSplit}
            />
          )}
          <section className="card space-y-4 p-5">
            <LogoUploader symbol={symbolClean} logoUri={logoUri} setLogoUri={setLogoUri} />

            <Field label="Name" hint={`${name.length}/${NAME_MAX}`}>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
                placeholder="Acme Treasury Index"
                maxLength={NAME_MAX}
              />
            </Field>

            <Field label="Ticker" hint={`$${symbolClean || "TICKER"}`}>
              <input
                className="input uppercase"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.slice(0, SYMBOL_MAX))}
                placeholder="ACME"
                maxLength={SYMBOL_MAX}
              />
            </Field>

            <Field label="Category">
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={cn("tab", category === c ? "tab-active" : "tab-idle")}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Description" hint={`${description.length}/${DESC_MAX}`}>
              <textarea
                className="input min-h-[96px] resize-y"
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, DESC_MAX))}
                placeholder="What is this project, and what does its treasury hold?"
                maxLength={DESC_MAX}
              />
              {hasLink && (
                <p className="mt-1 text-xs text-negative">
                  Links aren&apos;t allowed in the description. Put them in the X / Telegram fields below.
                </p>
              )}
            </Field>

            {/* Links — all optional, all self-declared and unverified. Stored in the
                pinned metadata JSON so they live on IPFS with the rest and anyone can
                read them without our interface. */}
            <div className="space-y-3">
              <div className="field-label mb-0">
                Links <span className="text-text-faint">(optional)</span>
              </div>
              <Field label="Website">
                <PrefixInput prefix="https://" value={website} onChange={setWebsite} placeholder="yourproject.xyz" />
                {!websiteValid && (
                  <p className="mt-1 text-xs text-negative">Enter a valid website (https only, e.g. yourproject.xyz).</p>
                )}
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="X">
                  <PrefixInput prefix="x.com/" value={xHandle} onChange={setXHandle} placeholder="handle" />
                  {!xValid && (
                    <p className="mt-1 text-xs text-negative">Enter a valid X handle (letters, numbers, underscore).</p>
                  )}
                </Field>
                <Field label="Telegram">
                  <PrefixInput prefix="t.me/" value={tgHandle} onChange={setTgHandle} placeholder="handle" />
                  {!tgValid && (
                    <p className="mt-1 text-xs text-negative">Enter a valid t.me handle or invite link.</p>
                  )}
                </Field>
              </div>
              <p className="text-xs text-text-faint">
                Shown on your token page as-is. BALLAST doesn&apos;t verify project links.
              </p>
            </div>
          </section>

          {/* Pool pairing — which quote asset(s) this token's pool(s) trade
              against. Independent of the treasury mode below (a token can be
              paired against several stock quote assets whether or not it also
              holds a backing treasury). Always at least WETH; up to
              maxQuoteAssets total. Placed directly under Token — this is the
              first real decision after naming the project (Pons/LONG
              ordering), before treasury, which is clearly optional. */}
          {cap.stockPairs ? (
            <section className="card space-y-3 p-5">
              <Field label={`Pool pairing${maxQuoteAssets !== undefined ? ` (up to ${maxQuoteAssets})` : ""}`}>
                {!quoteAssetsReady ? (
                  <InlineNotice>Deploy the factory and set NEXT_PUBLIC_FACTORY_ADDRESS to enable pool pairing.</InlineNotice>
                ) : quoteAssetsLoading ? (
                  <AssetPickerSkeleton />
                ) : (
                  <PairingScroller
                    items={quoteCandidates.map((c) => candidateToPairingItem(c))}
                    selectable
                    selectedKeys={new Set(quoteAssets)}
                    onToggle={(key) => toggleQuoteAsset(key as Address)}
                    atCap={quoteAssets.length >= maxQuotes}
                    size="lg"
                  />
                )}
                <p className="mt-2 text-xs text-text-faint">
                  Each pick gets its own Uniswap v4 pool with an equal share of the supply. Every pool opens at 1 ETH.
                </p>
              </Field>
            </section>
          ) : (
            // Single native-paired pool (gen-5 / BNB / Solana). Stock/RWA pairs are a
            // gen-4 (AssetRegistry) feature — not on these chains.
            <section className="card space-y-3 p-5">
              <Field label="Pool pairing">
                <div className="flex items-center justify-between rounded-input border border-border bg-bg p-3 text-sm">
                  <span className="text-text-muted">Paired with</span>
                  <span className="chip chip-neutral">
                    <ChainLogo chainId={info.isSolana ? "solana" : info.chainId} size={13} />
                    {info.quoteSymbol}
                  </span>
                </div>
                <p className="mt-2 text-xs text-text-faint">
                  One {info.quoteSymbol} pool, liquidity locked forever at graduation. Stock/RWA pairs are not on this
                  chain yet.
                </p>
              </Field>
            </section>
          )}

          {/* Treasury */}
          {cap.treasuryBacking ? (
          <section className="card space-y-4 p-5">
            <div className="grid grid-cols-2 gap-2 rounded-card border border-border p-1">
              {(["ballast", "none"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={cn("tab-segment border", mode === m ? "tab-active" : "tab-idle")}
                >
                  {m === "ballast" ? "Ballast this launch" : "No treasury"}
                </button>
              ))}
            </div>

            <OpeningIsFixedNote openFdv={openFdv} />

            {mode === "none" ? (
              <UnbackedOpening />
            ) : !registryReady ? (
              <InlineNotice>Deploy the AssetRegistry and set NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS.</InlineNotice>
            ) : assetsLoading ? (
              <Field label="Treasury asset">
                <AssetPickerSkeleton />
              </Field>
            ) : assetsError ? (
              <InlineNotice tone="warning">
                Couldn&apos;t read the asset registry — the RPC may be down. This is a failed read, not &ldquo;no
                assets.&rdquo; Retry shortly.
              </InlineNotice>
            ) : !hasAssets ? (
              <InlineNotice>
                No allowed assets yet. The protocol owner must allowlist an asset before a backed launch is possible.
              </InlineNotice>
            ) : (
              <>
                <Field label="Treasury asset">
                  <TreasuryAssetScroller
                    assets={assets}
                    selectedAddr={assetAddr}
                    onSelect={setAssetAddr}
                    now={now}
                  />
                </Field>

                <Field label="Amount to deposit">
                  <div className="relative">
                    <input
                      className="input pr-16"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="0.0"
                      disabled={!selected}
                    />
                    {selected && balance !== undefined && (
                      <button
                        type="button"
                        onClick={() => setAmount(formatUnits(balance, selected.decimals ?? 18))}
                        className="absolute right-2 top-1/2 flex min-h-[44px] -translate-y-1/2 items-center rounded bg-border px-2 text-xs font-medium text-text-secondary hover:text-text-primary md:min-h-0 md:py-1"
                      >
                        Max
                      </button>
                    )}
                  </div>
                  {selected && balance !== undefined && (
                    <p className="mt-1 text-xs text-text-faint">
                      Balance: {formatTokenAmount(balance, { decimals: selected.decimals ?? 18 })}
                      <span className="whitespace-nowrap">&nbsp;{selected.symbol}</span>
                    </p>
                  )}
                  {belowMin && selected && <p className="mt-1 text-xs text-warning">Below the minimum deposit for this asset.</p>}
                  {overBalance && <p className="mt-1 text-xs text-negative">More than your wallet holds.</p>}
                  <p className="mt-1.5 text-xs text-text-faint">Doesn&apos;t change the opening price.</p>
                </Field>

                <Field label="Withdrawal notice period">
                  <div className="grid grid-cols-3 gap-2">
                    {NOTICE_OPTIONS.map((o) => (
                      <button
                        key={o.days}
                        type="button"
                        onClick={() => setNoticeDays(o.days)}
                        className={cn(
                          "tab-block flex flex-col items-center gap-0.5 py-5",
                          noticeDays === o.days ? "tab-active" : "tab-idle",
                        )}
                      >
                        <span className="text-2xl font-semibold tabular-nums">{o.days}</span>
                        <span className="text-xs text-text-faint">days</span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-text-muted">
                    You can withdraw only what you deposit; every withdrawal is announced and delayed by this period.
                    Permanent — can&apos;t be changed later.
                  </p>
                </Field>

                {/* Market-hours gate — surfaced HERE, before signing (spec 2.3). The
                    gate is market hours; a quiet-but-live feed is shown as info, not
                    blocked. */}
                {selected && !marketOpen ? (
                  <div className="rounded-card border border-warning-border bg-warning-bg p-4 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-warning">
                      <span aria-hidden>⚠</span> Market closed — a backed launch can&apos;t price yet
                    </div>
                    <p className="mt-2 text-text-secondary">
                      A backed launch prices at your treasury&apos;s live value, so {selected.symbol}&apos;s market must
                      be open.{" "}
                      {lastPublishedAgeSec !== undefined && (
                        <>Last feed print {fmtPublishedAge(lastPublishedAgeSec)} ago. </>
                      )}
                      {nextOpen ? (
                        <>Next window: <span className="font-semibold text-text-primary">{formatEt(nextOpen)}</span>.</>
                      ) : (
                        <>Next open time is beyond our calendar — check back near a weekday session.</>
                      )}
                    </p>
                  </div>
                ) : selected && freshness?.tier === "stale" ? (
                  <div className="rounded-card border border-negative/40 bg-negative/10 p-4 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-negative">
                      <span aria-hidden>⚠</span> {selected.symbol}&apos;s feed looks down
                    </div>
                    <p className="mt-2 text-text-secondary">
                      Market&apos;s open but the feed hasn&apos;t published on schedule
                      {lastPublishedAgeSec !== undefined && <> (last {fmtPublishedAge(lastPublishedAgeSec)} ago)</>}, so
                      its price can&apos;t open the pool. Try again once it&apos;s publishing.
                    </p>
                  </div>
                ) : selected && lastPublishedAgeSec !== undefined ? (
                  // Open market, live feed: state the real age as information, so a
                  // quiet-but-current price is explained rather than silently trusted.
                  <p className="text-xs text-text-faint">
                    {selected.symbol}&apos;s feed last published {fmtPublishedAge(lastPublishedAgeSec)} ago —{" "}
                    {lastPublishedAgeSec > 3600 ? "quiet market, price current." : "trading."}
                  </p>
                ) : null}
              </>
            )}
          </section>
          ) : (
            <NotOnThisChain title="Treasury &amp; backing">
              A verifiable on-chain treasury with backing-per-token is a Robinhood-chain feature. Not on {info.name} yet.
            </NotOnThisChain>
          )}

          {/* Fees — gen-5 chains (creatorFee) show the creator-picked fee + 3-bucket
              split; gen-4 shows the 5-bucket FeeRouter. Default 100% creator leaves
              the gen-4 behavior unchanged (routerIsDefault), and only a non-default
              split routes the gen-4 launch through FeeRouterFactory. */}
          {cap.creatorFee ? (
            <Gen5FeeSection
              feePct={creatorFeePct}
              onFeePct={setCreatorFeePct}
              split={v5Split}
              onSplit={setV5Split}
              quoteSymbol={info.quoteSymbol}
            />
          ) : cap.feeRouterBuckets && isFeeRouterFactoryConfigured ? (
            <FeesSection split={routerSplit} onChange={setRouterSplit} allowParent={isFeeRouterV2Active} thisTokenSymbol={symbolClean} />
          ) : null}

          {/* Advanced — creator wallet. See note: the factory records msg.sender as
              creator; there is no override parameter, so we surface the address as a
              read-only fact rather than a non-functional input. */}
          <section className="card p-5">
            <button
              type="button"
              onClick={() => setAdvanced((a) => !a)}
              className="flex w-full items-center justify-between text-sm font-medium text-text-secondary"
            >
              Advanced
              <span className="text-text-faint">{advanced ? "–" : "+"}</span>
            </button>
            {advanced && (
              <div className="mt-3 space-y-2 text-sm text-text-muted">
                <div className="flex items-center justify-between">
                  <span>Creator address</span>
                  <span className="font-mono text-text-primary">{account ? shortAddress(account) : "connect a wallet"}</span>
                </div>
                <p className="text-xs text-text-faint">
                  The launching wallet is recorded on-chain as creator and earns the creator fee share. Can&apos;t be
                  changed after launch.
                </p>
              </div>
            )}
          </section>

          {/* Primary action. Inside the Telegram Mini App the CTA is Telegram's
              native MainButton (pinned below the webview safe area, so it can't be
              covered by the in-page preview bar); the in-page block then shows only
              context (acting wallet + balance), never a competing button. In a
              normal browser it renders the usual in-page buttons. */}
          {!info.launchable ? (
            // Chain registered + page fully rendered, but the Ballast contracts
            // aren't deployed here yet (BNB) or it's non-EVM pending Meteora
            // (Solana) — so launching is disabled. No call is ever built.
            <div className="space-y-2">
              <button className="btn-primary w-full" disabled>
                {info.isSolana ? "Launching on Solana soon." : `Launching on ${info.name} soon.`}
              </button>
            </div>
          ) : miniApp ? (
            <MiniAppPrimaryAction
              account={account}
              wrongNetwork={wrongNetwork}
              isSwitching={isSwitching}
              switchToRobinhood={switchToRobinhood}
              formValid={formValid}
              symbol={symbolClean}
              confirmOpen={confirmOpen}
              onReview={openConfirm}
              connect={() => {
                if (appKitEnabled) {
                  void openWalletModal();
                  return;
                }
                const injected = connectors[0];
                if (injected) connect({ connector: injected });
              }}
            />
          ) : !account ? (
            <div className="card p-4 text-center text-sm text-text-muted">
              <p className="mb-3">Connect a wallet to launch.</p>
              <div className="flex justify-center"><ConnectButton /></div>
            </div>
          ) : wrongNetwork ? (
            <button className="btn-primary w-full" onClick={() => void switchToRobinhood()} disabled={isSwitching}>
              {isSwitching ? "Switching…" : `Switch to ${targetChainName}`}
            </button>
          ) : (
            <>
              {/* Which wallet is launching, and its funds — both read through our
                  own transport (not reown's modal) so the acting address and a zero
                  balance are both visible up front. */}
              <ActingAs className="mb-2 w-full" label="Launching from" />
              <div className="mb-2 flex items-center justify-between text-xs text-text-muted">
                <span>Wallet balance</span>
                <WalletBalance />
              </div>
              <button className="btn-primary w-full" disabled={!formValid} onClick={openConfirm}>
                Review &amp; launch ${symbolClean || "TICKER"}
              </button>
            </>
          )}
          {pinError && <p className="text-center text-xs text-negative">{pinError}</p>}
        </MotionSection>

        {/* ── RIGHT: live preview — desktop only (lg+). On mobile the same
            PreviewCard renders inside MobilePreviewSheet below, as a
            collapsible bottom sheet instead of an in-flow block. ────────── */}
        <div className="hidden min-w-0 lg:block">
          <MotionSection className="lg:sticky lg:top-20">
            <PreviewCard
              info={info}
              opening={opening}
              creatorFeePct={creatorFeePct}
              v5Split={v5Split}
              name={name.trim()}
              symbol={symbolClean}
              category={category}
              logoUri={logoUri}
              backed={backed}
              selected={selected}
              amount={amount}
              preview={preview}
              feeSplit={feeSplit}
              feeLoading={feeLoading}
              feeConfigured={feeConfigured}
              routerSplit={routerSplit}
              isV2={isFeeRouterV2Active}
              freshness={freshness}
              openFdv={openFdv}
              quoteAssets={quoteAssets}
              quoteCandidates={quoteCandidates}
              assets={assets}
            />
          </MotionSection>
        </div>
      </div>

      <MobilePreviewSheet
        info={info}
        opening={opening}
        symbol={symbolClean}
        logoUri={logoUri}
        backed={backed}
        preview={preview}
        openFdv={openFdv}
        miniApp={miniApp}
      >
        <PreviewCard
          info={info}
          opening={opening}
          creatorFeePct={creatorFeePct}
          v5Split={v5Split}
          name={name.trim()}
          symbol={symbolClean}
          category={category}
          logoUri={logoUri}
          backed={backed}
          selected={selected}
          amount={amount}
          preview={preview}
          feeSplit={feeSplit}
          feeLoading={feeLoading}
          feeConfigured={feeConfigured}
          routerSplit={routerSplit}
          isV2={isFeeRouterV2Active}
          freshness={freshness}
          openFdv={openFdv}
          quoteAssets={quoteAssets}
          quoteCandidates={quoteCandidates}
          assets={assets}
        />
      </MobilePreviewSheet>

      {confirmOpen && (
        <ConfirmModal
          info={info}
          opening={opening}
          creatorFeePct={creatorFeePct}
          v5Split={v5Split}
          name={name.trim()}
          symbol={symbolClean}
          backed={backed}
          selected={selected}
          amount={amount}
          preview={preview}
          noticeDays={noticeDays}
          feeSplit={feeSplit}
          feeLoading={feeLoading}
          feeConfigured={feeConfigured}
          openFdv={openFdv}
          quoteAssetLabels={quoteAssets.map((a) => quoteOptions.find((o) => o.address === a)?.symbol ?? shortAddress(a))}
          account={account}
          miniApp={miniApp}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={confirmAndLaunch}
        />
      )}
    </>
  );
}

// ── Telegram Mini App primary action ────────────────────────────────────────────
// The real CTA is Telegram's native MainButton (driven by useTelegramMainButton),
// which lives in the system chrome below the webview safe area and therefore can't
// be covered by the in-page preview bar — the exact overlap this replaces. The
// returned JSX is context only: which wallet is launching and its balance. While
// the confirm modal is open the MainButton is hidden (the modal has its own
// Confirm/Cancel and the native BackButton closes it). Connect/switch/review are
// all expressed through the one MainButton by swapping its label + action.
function MiniAppPrimaryAction(p: {
  account?: Address;
  wrongNetwork: boolean;
  isSwitching: boolean;
  switchToRobinhood: () => void | Promise<void>;
  formValid: boolean;
  symbol: string;
  confirmOpen: boolean;
  onReview: () => void;
  connect: () => void;
}) {
  let text: string;
  let enabled: boolean;
  let action: () => void;
  if (!p.account) {
    text = "Connect wallet";
    enabled = true;
    action = p.connect;
  } else if (p.wrongNetwork) {
    text = p.isSwitching ? "Switching network…" : "Switch to Robinhood Chain";
    enabled = !p.isSwitching;
    action = () => void p.switchToRobinhood();
  } else {
    text = `Review & launch $${p.symbol || "TICKER"}`;
    enabled = p.formValid;
    action = p.onReview;
  }

  useTelegramMainButton({
    text,
    visible: !p.confirmOpen,
    enabled,
    progress: Boolean(p.account) && p.wrongNetwork && p.isSwitching,
    onClick: action,
  });

  if (!p.account) {
    return (
      <div className="card p-4 text-center text-sm text-text-muted">
        Connect your wallet below to launch. Your wallet signs the launch; Ballast never holds your keys or funds.
      </div>
    );
  }
  if (p.wrongNetwork) {
    return (
      <div className="card p-4 text-center text-sm text-text-muted">
        Wrong network. Use the button below to switch to {activeChain.name}.
      </div>
    );
  }
  return (
    <div className="card space-y-2 p-4">
      <ActingAs className="w-full" label="Launching from" />
      <div className="flex items-center justify-between text-xs text-text-muted">
        <span>Wallet balance</span>
        <WalletBalance />
      </div>
      {!p.formValid && (
        <p className="text-xs text-text-faint">Complete the form above to enable the launch button below.</p>
      )}
    </div>
  );
}

type OpenFdv = ReturnType<typeof useOpeningFdv>;

// Every launch — backed or not, one quote asset or two — opens at the SAME
// fixed ~1 ETH fully-diluted valuation (docs/phase2-combination-design.md
// §1). A treasury deposit changes the backing figure shown elsewhere in this
// flow, never this number. Shown once, above both the "Ballast this launch"
// and "No treasury" branches, so a creator sees it regardless of which they
// pick. The figure is read live from the factory's UNBACKED_TICK and the
// ETH/USD feed — see useOpeningFdv.
function OpeningIsFixedNote({ openFdv }: { openFdv: OpenFdv }) {
  const eth = openFdv.fdvWeth;
  const usd = fmtUsdApprox(openFdv.fdvUsd);
  return (
    <div className="flex items-center justify-between gap-3 rounded-input border border-border bg-bg p-3">
      <span className="eyebrow min-w-0">Opening valuation — fixed, regardless of treasury</span>
      <span className="shrink-0 text-right">
        <span className="figure-primary block tabular-nums">{fmtEthFdv(eth)}</span>
        {usd && <span className="metric-secondary tabular-nums">{usd}</span>}
      </span>
    </div>
  );
}

// Unbacked-specific facts only — the fixed opening figure itself now lives in
// OpeningIsFixedNote above, shown for both branches.
function UnbackedOpening() {
  return (
    <p className="text-sm text-text-secondary">
      No treasury. Priced in WETH, so the dollar figure above moves with ETH. No oracle, so it can launch any hour —
      and you can add a treasury later.
    </p>
  );
}

// ── Live preview card ─────────────────────────────────────────────────────────
function PreviewCard(p: {
  info: CreateChainInfo;
  opening: OpeningValuation;
  creatorFeePct: number;
  v5Split: Gen5Split;
  name: string; symbol: string; category: string; logoUri: string;
  backed: boolean; selected?: AllowedAsset; amount: string;
  preview: { usd: bigint; perToken: bigint } | null;
  feeSplit?: { creatorPct: number; platformPct: number; referrerPct: number; feePct: number };
  feeLoading?: boolean;
  feeConfigured?: boolean;
  routerSplit: RouterSplitBps;
  isV2: boolean;
  freshness?: { tier: string; label: string };
  openFdv?: OpenFdv;
  quoteAssets: Address[];
  quoteCandidates: QuoteAssetCandidate[];
  assets: AllowedAsset[];
}) {
  // Robinhood (gen-4) is the only chain with a live pre-launch opening valuation
  // (fixed UNBACKED_TICK in WETH) + stock pairing + the gen-4 fee buckets. Every
  // other chain shows chain-native values from the registry — never ETH/WETH/NVDA
  // defaults, and never an invented number where no on-chain source exists.
  // Keyed on networkId (NOT chainId): Solana's placeholder chainId is Robinhood's,
  // so a chainId check would wrongly render the gen-4 ETH preview for Solana.
  const rh = p.info.networkId === ROBINHOOD_CHAIN_ID;
  return (
    <section className="card-raised overflow-hidden">
      <div className="flex items-center gap-3 border-b border-border p-4">
        <AssetDisc src={ipfsToGateway(p.logoUri)} symbol={p.symbol} size={44} />
        <div className="min-w-0">
          <div className="truncate font-semibold text-text-primary">{p.name || "Your project"}</div>
          <div className="metric-secondary">${p.symbol || "TICKER"} · {p.category}</div>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {/* Backing per token (backed) or the live opening valuation (unbacked) — the
            reason the preview lives on the same screen. Reflects the input; it never
            counts up (Phase 4 motion rule 2). */}
        <div className={cn("rounded-input border bg-bg p-4", p.backed ? "border-accent" : "border-border")}>
          <div className="eyebrow">
            {p.backed ? "Backing per token" : "Opening valuation"}
          </div>
          <div className="mt-1 figure-primary text-3xl tabular-nums">
            {/* Keyed by the formatted value so a change crossfades the new figure
                in (Phase 3) — it appears settled, never counts up toward a value
                (hard rule 2). Reduced-motion makes this an instant swap. */}
            {(() => {
              const v = p.backed
                ? p.preview
                  ? formatBackingPerToken(p.preview.perToken)
                  : "—"
                : rh
                  ? fmtEthFdv(p.openFdv?.fdvWeth)
                  : // Off Robinhood: the real opening valuation from the chain's factory
                    // opening tick (Elysium "≈ 27 HYPE"); "—" where no source exists yet.
                    formatOpeningFdv(p.opening);
              return (
                <span key={v} className="anim-fade inline-block">
                  {v}
                </span>
              );
            })()}
          </div>
          {p.backed ? (
            <div className="metric-secondary mt-0.5">
              {p.preview ? `${formatUsd(p.preview.usd, { compact: true })} treasury across 1B tokens` : "enter a treasury amount"}
            </div>
          ) : rh ? (
            <div className="metric-secondary mt-0.5 tabular-nums">
              {/* USD only when there IS a price source (the ETH/USD feed). Off Robinhood
                  there's no feed, so no USD line — never the ETH price on another chain. */}
              {fmtUsdApprox(p.openFdv?.fdvUsd) ? `${fmtUsdApprox(p.openFdv?.fdvUsd)} · moves with ETH` : "priced in WETH · moves with ETH"}
            </div>
          ) : (
            <div className="metric-secondary mt-0.5">
              {p.opening.planned
                ? "Planned · set at launch"
                : formatOpeningUsd(p.opening)
                  ? `${formatOpeningUsd(p.opening)} · moves with ${p.opening.symbol}`
                  : p.opening.fdv !== undefined
                    ? `Fixed at launch · priced in ${p.opening.symbol}`
                    : "Set at launch"}
            </div>
          )}
        </div>

        {/* Pool pairing — logo chips for every picked quote asset, plus, for any
            picked stock (non-WETH), the implied per-token opening price in that
            stock's own units: (opening FDV in USD) ÷ (its live oracle USD price)
            ÷ 1B supply. The opening FDV itself never moves with this pick — only
            the units it's expressed in do. */}
        {rh ? (
          <>
            {p.quoteAssets.length > 0 && (
              <PreviewRow label="Pairing">
                <span className="inline-flex items-center gap-1.5">
                  {p.quoteAssets.map((addr) => {
                    const c = p.quoteCandidates.find((x) => x.address.toLowerCase() === addr.toLowerCase());
                    const sym = c?.symbol ?? shortAddress(addr);
                    return (
                      <span key={addr} title={sym}>
                        <AssetDisc identity={{ status: "recognized", symbol: sym }} size={18} />
                      </span>
                    );
                  })}
                </span>
              </PreviewRow>
            )}
            {p.quoteAssets
              .filter((addr) => !WETH_ADDRESS || addr.toLowerCase() !== WETH_ADDRESS.toLowerCase())
              .map((addr) => {
                const asset = p.assets.find((a) => a.address.toLowerCase() === addr.toLowerCase());
                if (!asset?.price || !asset.priceDecimals || !p.openFdv?.fdvUsd) return null;
                const stockUsd = Number(asset.price) / 10 ** asset.priceDecimals;
                if (stockUsd <= 0) return null;
                const implied = p.openFdv.fdvUsd / stockUsd / SUPPLY_WHOLE;
                return (
                  <PreviewRow key={addr} label={`Opens at (${asset.symbol ?? "asset"})`}>
                    {implied.toLocaleString("en", { maximumSignificantDigits: 3 })} {asset.symbol}
                  </PreviewRow>
                );
              })}
          </>
        ) : (
          // Off Robinhood the pool pairs only against the chain's wrapped native —
          // no stock/RWA quote, so no "Opens at (NVDA)" row. Icon + symbol from the registry.
          <PreviewRow label="Pairing">
            <span className="inline-flex items-center gap-1.5">
              <ChainLogo chainId={p.info.isSolana ? "solana" : p.info.chainId} size={18} />
              {p.info.quoteSymbol}
            </span>
          </PreviewRow>
        )}

        {/* Treasury composition */}
        {p.backed && (
          <PreviewRow label="Treasury">
            {p.selected && p.amount ? (
              <span className="inline-flex items-center gap-1.5">
                <AssetDisc symbol={p.selected.symbol} size={18} identity={identityFor(p.selected)} />
                {p.amount} {p.selected.symbol}
                {p.preview ? <span className="text-text-muted"> · {formatUsd(p.preview.usd, { compact: true })}</span> : null}
              </span>
            ) : (
              <span className="text-right text-text-faint">
                {p.selected ? "Enter an amount to deposit" : "Choose an asset below"}
              </span>
            )}
          </PreviewRow>
        )}

        {p.backed && p.selected && (
          <PreviewRow label="Market hours">
            {p.freshness ? (
              <span className={p.freshness.tier === "fresh" ? "text-green" : "text-warning"}>{p.freshness.label}</span>
            ) : (
              <span className="text-text-faint">checking feed…</span>
            )}
          </PreviewRow>
        )}

        {rh ? (
          <FeeSplitBlock
            fee={p.feeSplit}
            loading={p.feeLoading}
            configured={p.feeConfigured}
            router={p.routerSplit}
            isV2={p.isV2}
          />
        ) : p.info.capabilities.creatorFee ? (
          // Gen-5: mirror the SAME form state the Gen5FeeSection on the left edits —
          // no gen-4 stakers/platform buckets, no "80% creator share" line (that split
          // is Robinhood-only). Rewards pay in this chain's quote asset.
          <Gen5FeeSplitPreview feePct={p.creatorFeePct} split={p.v5Split} quoteSymbol={p.info.quoteSymbol} />
        ) : (
          // Solana / BNB — fee config doesn't exist yet. State it, don't fabricate a split.
          <PreviewRow label="Fee split">
            <span className="text-text-faint">Set at launch</span>
          </PreviewRow>
        )}

        <PreviewRow label="Liquidity">Locked permanently</PreviewRow>
        <PreviewRow label="Creator allocation">
          <span className="text-green">None</span>
        </PreviewRow>

        <p className="border-t border-border pt-3 text-xs text-text-faint">
          100% of supply seeds the pool. No allocation, presale, or team bag — the one thing that sets a BALLAST launch
          apart.
        </p>
      </div>
    </section>
  );
}

// ── Mobile live preview — a collapsible bottom sheet ──────────────────────────
// Below lg, the full PreviewCard can't live in-flow (it would push the launch
// button far down the page on a phone). Collapsed, it's a thin bar pinned just
// above BottomNav showing the one figure that matters (backing per token /
// opening valuation); tapping it opens the same PreviewCard the desktop
// sidebar shows, as a sheet sliding up from the bottom. lg+ renders nothing
// (the desktop sticky sidebar already shows the real thing).
function MobilePreviewSheet({
  info,
  opening,
  symbol,
  logoUri,
  backed,
  preview,
  openFdv,
  miniApp = false,
  children,
}: {
  info: CreateChainInfo;
  opening: OpeningValuation;
  symbol: string;
  logoUri: string;
  backed: boolean;
  preview: { usd: bigint; perToken: bigint } | null;
  openFdv?: OpenFdv;
  miniApp?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Off Robinhood show the real per-chain opening valuation (Elysium "≈ 27 HYPE"),
  // same as the full card, never the ETH figure. Keyed on networkId (Solana's
  // placeholder chainId equals Robinhood's, so chainId would misfire).
  const rh = info.networkId === ROBINHOOD_CHAIN_ID;
  const figure = backed
    ? preview
      ? formatBackingPerToken(preview.perToken)
      : "—"
    : rh
      ? fmtEthFdv(openFdv?.fdvWeth)
      : formatOpeningFdv(opening);

  // In the app, this bar sits above the fixed BottomNav (52px) + the device inset.
  // In the Telegram Mini App there's no BottomNav and the CTA is the native
  // MainButton below the webview, so the bar only clears the safe-area inset.
  const barBottom = miniApp ? "env(safe-area-inset-bottom)" : "calc(52px + env(safe-area-inset-bottom))";
  // Native BackButton closes the expanded sheet (an inner step) in the Mini App.
  useTelegramBackButton({ visible: miniApp && open, onClick: () => setOpen(false) });

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        className="fixed inset-x-0 z-40 flex items-center justify-between border-t border-border bg-card px-4 py-3"
        style={{ bottom: barBottom }}
      >
        <span className="flex items-center gap-2.5">
          <AssetDisc src={ipfsToGateway(logoUri)} symbol={symbol} size={28} />
          <span className="text-xs text-text-muted">{backed ? "Backing per token" : "Opening valuation"}</span>
        </span>
        <span className="flex items-center gap-2">
          <span className="figure-primary text-sm tabular-nums">{figure}</span>
          <span aria-hidden className="text-text-faint">▲</span>
        </span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label="Close preview"
            className="absolute inset-0"
            onClick={() => setOpen(false)}
          />
          <div className="relative max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-border bg-bg pb-[env(safe-area-inset-bottom)]">
            <div className="sticky top-0 flex items-center justify-center border-b border-border bg-bg py-2">
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setOpen(false)}
                className="h-1.5 w-10 rounded-full bg-border-strong"
              />
            </div>
            <div className="p-4">{children}</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Confirm modal (spec 2.4) — deliberately blunt, no motion (Phase 4 rule 4). ──
function ConfirmModal(p: {
  info: CreateChainInfo;
  opening: OpeningValuation;
  creatorFeePct: number;
  v5Split: Gen5Split;
  name: string; symbol: string; backed: boolean; selected?: AllowedAsset; amount: string;
  preview: { usd: bigint; perToken: bigint } | null; noticeDays: number;
  feeSplit?: { creatorPct: number; platformPct: number; referrerPct: number };
  feeLoading?: boolean; feeConfigured?: boolean; openFdv?: OpenFdv;
  quoteAssetLabels: string[];
  account?: Address; miniApp?: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const rh = p.info.networkId === ROBINHOOD_CHAIN_ID;
  // Factory shown in the review: Robinhood's gen-4 BUILD-TIME constant (static, always
  // inlined); off Robinhood, the registry's deployed factory for that chain (Elysium's
  // is a hardcoded default, so it resolves on the client). Never the gen-4 address on
  // another chain.
  const factoryAddr = rh ? FACTORY_ADDRESS : getChainConfig(p.info.chainId).addresses.factory;
  // In the Mini App the native BackButton dismisses this confirm step; it only
  // renders while the modal is mounted, so it's shown here and hidden on unmount.
  useTelegramBackButton({ visible: Boolean(p.miniApp), onClick: p.onCancel });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center" role="dialog" aria-modal="true">
      <div className="card w-full max-w-md p-5">
        <h2 className="text-lg font-semibold text-text-primary">Confirm launch</h2>
        <p className="mt-1 text-sm text-text-muted">Everything below is written on-chain. Review before you sign.</p>

        <dl className="mt-4 divide-y divide-border">
          <ConfirmRow label="Token" value={`${p.name} · $${p.symbol}`} />
          <ConfirmRow
            label="Treasury"
            value={p.backed && p.selected ? `${p.amount} ${p.selected.symbol ?? "asset"}` : "None — unbacked"}
          />
          <ConfirmRow
            label={p.backed ? "Backing per token" : "Opening valuation"}
            value={
              p.backed
                ? p.preview
                  ? formatBackingPerToken(p.preview.perToken)
                  : "—"
                : rh
                  ? `${fmtEthFdv(p.openFdv?.fdvWeth)}${fmtUsdApprox(p.openFdv?.fdvUsd) ? ` (${fmtUsdApprox(p.openFdv?.fdvUsd)})` : ""}`
                  : p.opening.planned
                    ? `${formatOpeningFdv(p.opening)} (planned)`
                    : formatOpeningFdv(p.opening)
            }
          />
          <ConfirmRow label="Withdrawal notice" value={p.backed ? `${p.noticeDays} days (permanent)` : "n/a — unbacked"} />
          <ConfirmRow
            label="Pool pairing"
            value={rh ? p.quoteAssetLabels.map((s) => `$${s}`).join(", ") : `$${p.info.quoteSymbol}`}
          />
          <ConfirmRow
            label="Fee split"
            value={
              rh
                ? feeSplitText(p.feeSplit, p.feeLoading, p.feeConfigured)
                : p.info.capabilities.creatorFee
                  ? `${p.creatorFeePct}% fee · ${p.v5Split.creatorPct}% creator · ${p.v5Split.buybackPct}% buyback & burn · ${p.v5Split.rewardsPct}% rewards`
                  : "Set at launch"
            }
          />
          <ConfirmRow label="Creator" value={p.account ? shortAddress(p.account) : "—"} mono />
          <ConfirmRow label="Network" value={p.info.name} />
          <ConfirmRow label="Factory" value={factoryAddr ? shortAddress(factoryAddr) : "—"} mono />
        </dl>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button className="btn-secondary" onClick={p.onCancel}>Cancel</button>
          <button className="btn-primary" onClick={p.onConfirm}>Confirm &amp; launch</button>
        </div>
      </div>
    </div>
  );
}

// ── Transaction progress (spec 2.5) ────────────────────────────────────────────
function LaunchProgress(p: {
  symbol: string; pinning: boolean;
  steps: ReturnType<typeof useLaunchRunner>["steps"];
  isRunning: boolean;
  launched: { token: Address } | null;
  networkId: NetworkId;
  onResume: () => void;
}) {
  const explorerUrl = p.networkId === "solana" ? "" : getChainConfig(p.networkId).explorerUrl;
  const errorStep = p.steps.find((s) => s.status === "error");
  const lostStep = p.steps.find((s) => s.status === "lost");
  // A lost LAUNCH tx is the one case we must NOT auto-retry: we never decoded the
  // token, so retrying would deploy a duplicate. Every later lost step is safe to
  // resume because the runner prechecks on-chain and skips completed work.
  const lostAtLaunch = lostStep?.key === "launch";
  const canResume = !p.isRunning && (Boolean(errorStep) || (Boolean(lostStep) && !lostAtLaunch));

  return (
    <div className="mx-auto max-w-md">
      <section className="card p-5">
        <h2 className="text-sm font-semibold text-text-primary">Launching ${p.symbol}</h2>
        {p.pinning && <p className="mt-2 text-sm text-text-muted">Pinning project metadata to IPFS…</p>}
        <ol className="mt-4 space-y-3">
          {p.steps.map((s) => (
            <li key={s.key} className="flex items-start gap-3">
              <StepDot status={s.status} />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-text-primary">{s.label}</div>
                {s.txHash && (
                  <a
                    className="break-all text-xs text-text-faint hover:text-text-secondary"
                    href={`${explorerUrl}/tx/${s.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {s.status === "confirming"
                      ? "Waiting for confirmation · view on Blockscout ↗"
                      : "View on Blockscout ↗"}
                  </a>
                )}
                {s.error && <div className="text-xs text-negative">{s.error}</div>}
              </div>
            </li>
          ))}
        </ol>

        {/* Lost = timed out, outcome unknown. Never a red X + blind Retry — the tx
            may have succeeded and retrying could double-deploy. Show the hash and
            send them to the explorer first. */}
        {lostStep && !p.isRunning && (
          <div className="note note-warning mt-4">
            <div className="font-semibold text-warning">We lost track of this transaction</div>
            <p className="mt-1 text-text-secondary">
              It may still have succeeded — check Blockscout before retrying, so you don&apos;t send it twice.
            </p>
            {lostStep.txHash && (
              <a
                className="mt-2 block break-all font-mono text-xs text-text-primary underline underline-offset-2"
                href={`${explorerUrl}/tx/${lostStep.txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                {lostStep.txHash} ↗
              </a>
            )}
            {p.launched && (
              <Link
                href={tokenHref(p.launched.token, p.networkId === "solana" ? undefined : p.networkId)}
                className="mt-2 inline-block text-xs text-green underline underline-offset-2"
              >
                Open the token page — resume from there if the pool isn&apos;t seeded ↗
              </Link>
            )}
          </div>
        )}

        {canResume && (
          <button className="btn-primary mt-4 w-full" onClick={p.onResume}>
            {lostStep ? "I checked Blockscout — resume" : "Resume"}
          </button>
        )}
      </section>
    </div>
  );
}

function SuccessCard({
  token,
  symbol,
  logoUri,
  networkId = ROBINHOOD_CHAIN_ID,
}: {
  token: Address;
  symbol: string;
  logoUri: string;
  networkId?: NetworkId;
}) {
  const explorerUrl = networkId === "solana" ? "" : getChainConfig(networkId).explorerUrl;
  return (
    <div className="mx-auto max-w-md">
      <section className="card p-6 text-center">
        <div className="mx-auto w-fit"><AssetDisc src={ipfsToGateway(logoUri)} symbol={symbol} size={48} /></div>
        <h2 className="mt-3 text-lg font-semibold text-text-primary">${symbol} is live</h2>
        <p className="mt-1 text-sm text-text-muted">Its pool is seeded and the LP is locked permanently.</p>
        <div className="mt-4 grid gap-2">
          <Link href={tokenHref(token, networkId === "solana" ? undefined : networkId)} className="btn-primary">View ${symbol}</Link>
          <a
            className="btn-secondary"
            href={`${explorerUrl}/token/${token}`}
            target="_blank"
            rel="noreferrer"
          >
            View token on explorer ↗
          </a>
          <div className="flex justify-center">
            <ShareOnX params={{ type: "launch", ticker: symbol, token }} />
          </div>
        </div>
      </section>
      {/* The basket/treasury flow is a gen-4 (Robinhood) feature — stock tokens and a
          backing treasury don't exist on other chains, so hide it off Robinhood. */}
      {isBasketEnabled && networkId === ROBINHOOD_CHAIN_ID && (
        <section className="card mt-4 p-5">
          <h3 className="text-sm font-semibold text-text-primary">Optional: add a basket</h3>
          <p className="mt-1 text-xs text-text-muted">
            Swap ETH into up to 6 stock tokens and deposit them into ${symbol}&apos;s treasury. Set it up from the
            Backing page whenever you&apos;re ready.
          </p>
          <Link href={`/app/backing/${token}`} className="btn-secondary mt-3 inline-block">
            Set up on the Backing page
          </Link>
        </section>
      )}
      {isRamsesEnabled && (
        <section className="card mt-4 p-5">
          <h3 className="text-sm font-semibold text-text-primary">Optional: back ${symbol} with a Ramses locked pool</h3>
          <p className="mt-1 text-xs text-text-muted">
            A separate, permanently locked liquidity position on Ramses (1% fee tier). 80% of its fees go to you, 20% to
            the protocol. Set it up from the Backing page whenever you&apos;re ready.
          </p>
          <Link href={`/app/backing/${token}`} className="btn-secondary mt-3 inline-block">
            Set up on the Backing page
          </Link>
        </section>
      )}
    </div>
  );
}

// ── Logo uploader — a proper dropzone with the public/permanent IPFS gate ───────
// Replaces the old coloured-circle + separate button (Discover/create Phase 1). The
// whole square is the click/drop target; it is disabled and dimmed until the consent
// box is ticked, because the upload is permanent and public.
function LogoUploader({
  symbol,
  logoUri,
  setLogoUri,
}: {
  symbol: string;
  logoUri: string;
  setLogoUri: (v: string) => void;
}) {
  const [ack, setAck] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [dragOver, setDragOver] = useState(false);
  const [manual, setManual] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function onFile(file: File) {
    setError(undefined);
    if (!isAcceptedImage(file)) {
      setError("That file type isn’t supported — use a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("That image is over 1 MB. Pick a smaller file.");
      return;
    }
    setUploading(true);
    try {
      const resized = await resizeImage(file, 512);
      const uri = await pinFile(resized, "logo.png");
      setLogoUri(uri);
    } catch (e) {
      setError(e instanceof Error ? `Pinning failed — ${e.message}` : "Pinning to IPFS failed. Try again.");
    } finally {
      setUploading(false);
    }
  }

  const preview = ipfsToGateway(logoUri);
  const hasImage = Boolean(logoUri);
  const locked = !ack;

  function open() {
    if (!locked && !uploading) inputRef.current?.click();
  }

  return (
    <div className="space-y-2">
      <div
        role="button"
        tabIndex={locked ? -1 : 0}
        aria-label={hasImage ? "Replace logo" : "Upload logo"}
        aria-disabled={locked}
        onClick={open}
        onKeyDown={(e) => {
          if (!locked && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            open();
          }
        }}
        onDragOver={(e) => {
          if (locked) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (locked) return;
          const f = e.dataTransfer.files?.[0];
          if (f) void onFile(f);
        }}
        className={cn(
          "group relative flex h-[140px] w-[140px] flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed px-3 text-center transition-colors",
          locked
            ? "cursor-not-allowed border-border-strong opacity-40"
            : dragOver
              ? "cursor-pointer border-green bg-surface-raised"
              : "cursor-pointer border-border-strong hover:border-green hover:bg-surface-raised",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
            e.target.value = ""; // allow re-selecting the same file after a remove
          }}
          disabled={uploading || locked}
        />

        {uploading ? (
          <>
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-green" aria-hidden />
            <span className="text-xs text-text-muted">Pinning to IPFS…</span>
          </>
        ) : hasImage ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview}
              alt={symbol ? `${symbol} logo` : "project logo"}
              className="absolute inset-0 h-full w-full rounded-card object-cover"
              onError={() => setError("That image URL couldn’t be loaded.")}
            />
            <span className="absolute inset-x-0 bottom-0 rounded-b-card bg-bg/70 py-1 text-xs text-text-secondary">
              Replace
            </span>
            <button
              type="button"
              aria-label="Remove logo"
              onClick={(e) => {
                e.stopPropagation();
                setLogoUri("");
                setError(undefined);
              }}
              className="absolute right-1.5 top-1.5 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-bg/80 text-text-secondary transition-colors hover:text-text-primary md:h-6 md:w-6"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </button>
          </>
        ) : error ? (
          <>
            <GalleryGlyph tone="negative" />
            <span className="text-xs text-negative">{error}</span>
          </>
        ) : (
          <>
            <GalleryGlyph className="group-hover:text-green" />
            <span className="text-xs text-text-muted group-hover:text-green">Upload logo</span>
          </>
        )}
      </div>

      <p className="max-w-[13rem] text-xs text-text-faint">
        PNG, JPG or WebP · up to 1 MB · resized to 512×512 and pinned to IPFS
      </p>

      {/* The consent gate — dropzone stays disabled/dimmed until this is ticked. */}
      <label className="flex cursor-pointer items-start gap-2 text-xs text-text-secondary">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 accent-green" />
        I understand the logo goes to public IPFS, is permanent, and isn’t reviewed before it appears.
      </label>
      {locked && (
        <p className="text-xs text-text-faint">
          Tick to enable uploading — pinned files are public and permanent.
        </p>
      )}

      {/* Errors show INSIDE the dropzone above; this keeps the manual-URL escape hatch
          for creators already hosting an image, without a separate upload button. */}
      {!locked && (
        <>
          <button
            type="button"
            onClick={() => setManual((m) => !m)}
            className="text-xs text-text-muted hover:text-text-secondary"
          >
            {manual ? "Hide" : "Already hosting your image? Paste a URL instead"}
          </button>
          {manual && (
            <input
              className="input"
              value={logoUri.startsWith("ipfs://") ? "" : logoUri}
              onChange={(e) => {
                setError(undefined);
                setLogoUri(e.target.value);
              }}
              placeholder="https://… or ipfs://…"
            />
          )}
        </>
      )}
    </div>
  );
}

// The empty-dropzone glyph — a gallery/image mark (rounded frame, a circle top-left,
// a diagonal "mountain" line). Inline SVG, no icon library (Phase 1 / "What not to
// do"). Faint by default; negative-toned when it marks an upload error.
function GalleryGlyph({ tone, className }: { tone?: "negative"; className?: string }) {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn(tone === "negative" ? "text-negative" : "text-text-faint", className)}
    >
      <rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8.5" cy="8.5" r="1.6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M21 15.5l-4.5-4.5L6 21.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Quote-asset candidate (from useQuoteAssets) → the shared PairingScroller's
// item shape. "ETH route" mirrors BallastRouter's actually-wired routes
// (lib/pairingAssets.ETH_ROUTE_TICKERS) — WETH itself always counts as one.
function candidateToPairingItem(c: QuoteAssetCandidate): PairingItem {
  return {
    key: c.address,
    symbol: c.symbol ?? shortAddress(c.address),
    isGreen: c.isGreen,
    hasEthRoute: c.isWeth || ETH_ROUTE_TICKERS.has((c.symbol ?? "").toUpperCase()),
  };
}

// Treasury-asset picker — same horizontal-scroller visual language as the pool
// pairing cards above, but showing the live feed price and the SAME freshness
// classification the launch gate uses, so a creator can see at a glance why a
// backed launch might be blocked (a resting/stale feed) before they commit.
function TreasuryAssetScroller({
  assets,
  selectedAddr,
  onSelect,
  now,
}: {
  assets: AllowedAsset[];
  selectedAddr: Address | "";
  onSelect: (a: Address) => void;
  now: number;
}) {
  return (
    <HorizontalScroller>
      {assets.map((a) => {
        const freshness = freshnessOf(a, now);
        const selected = selectedAddr === a.address;
        const tone =
          freshness?.tier === "fresh" ? "text-green" : freshness?.tier === "stale" ? "text-negative" : "text-warning";
        return (
          <button
            key={a.address}
            type="button"
            onClick={() => onSelect(a.address)}
            className={cn(
              "flex w-[116px] shrink-0 snap-start flex-col items-center gap-1.5 rounded-card border p-3 text-center transition-colors",
              selected
                ? "border-green bg-green-bg shadow-[0_0_0_1px_rgba(34,201,58,0.45),0_0_18px_-2px_rgba(34,201,58,0.55)]"
                : "border-border hover:border-text-faint",
            )}
          >
            <AssetDisc symbol={a.symbol} size={48} identity={identityFor(a)} />
            <span className="text-sm font-medium text-text-primary">{a.symbol ?? "asset"}</span>
            <span className="text-xs text-text-secondary">{formatFeedPrice(a.price, a.priceDecimals)}</span>
            {freshness ? (
              <span className={cn("text-[10px] uppercase tracking-wide", tone)}>{freshness.label}</span>
            ) : (
              <span className="h-[13px]" aria-hidden />
            )}
          </button>
        );
      })}
    </HorizontalScroller>
  );
}

// Raw Chainlink answer (price + its own decimals) → a dollar string. Feed decimals
// are read live per asset, never assumed 8 (CLAUDE.md rule 9 / research §3).
function formatFeedPrice(price?: bigint, dec?: number): string {
  if (price === undefined || dec === undefined) return "—";
  const v = Number(price) / 10 ** dec;
  return `$${Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}`;
}

// Gen-5 (Elysium/BNB) fee split in the preview — the creator-picked swap fee and
// the 3-bucket FeeRouterV5 split (creator / buyback & burn / rewards), bound to the
// SAME form state the Gen5FeeSection edits so the preview and the form never
// disagree. No stakers/platform buckets and no "applies to the 80% creator share"
// line — those are gen-4-only. Rewards pay in the chain's quote asset.
function Gen5FeeSplitPreview({
  feePct,
  split,
  quoteSymbol,
}: {
  feePct: number;
  split: Gen5Split;
  quoteSymbol: string;
}) {
  return (
    <div className="space-y-1.5 border-t border-border pt-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-text-muted">Swap fee</span>
        <span className="font-mono text-text-primary">{feePct}%</span>
      </div>
      <PreviewRow label="Creator">{split.creatorPct}%</PreviewRow>
      <PreviewRow label="Buyback &amp; burn">{split.buybackPct}%</PreviewRow>
      <PreviewRow label="Rewards">{split.rewardsPct}%</PreviewRow>
      <p className="text-xs text-text-faint">Rewards paid in {quoteSymbol}. Fixed at launch.</p>
    </div>
  );
}

// The EFFECTIVE split of the TOTAL swap fee: the platform's live FeeConfig split
// (creator/platform/referrer) with the creator share further divided across the
// router buckets the creator chose. Colours + labels match the split bar; 0%
// buckets are hidden; a subline states which share the router actually divides;
// a timing label states when the chosen split takes effect (v2: from launch;
// v1: 7-day schedule). The token page renders the identical helper output.
function FeeSplitBlock({
  fee,
  loading,
  configured,
  router,
  isV2,
}: {
  fee?: { creatorPct: number; platformPct: number; referrerPct: number };
  loading?: boolean;
  configured?: boolean;
  router: RouterSplitBps;
  isV2: boolean;
}) {
  if (!fee) {
    return (
      <PreviewRow label="Fee split">
        <FeeSplitValue split={fee} loading={loading} configured={configured} />
      </PreviewRow>
    );
  }
  const parts = effectiveSplitParts(fee, router);
  const isDefault =
    router.creatorBps === 10000 && router.treasuryBps === 0 && router.buybackBps === 0 && router.parentBurnBps === 0 && router.rewardsBps === 0;
  return (
    <div className="space-y-2 border-t border-border pt-3 text-sm">
      <span className="text-text-muted">Fee split</span>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {parts.map((pt) => (
          <span key={pt.key} className="inline-flex items-center gap-1.5 text-text-primary">
            <span className={cn("h-2 w-2 rounded-full", pt.color)} />
            <span className="text-text-secondary">{pt.label}</span>
            <span className="font-mono">{pt.pct}%</span>
          </span>
        ))}
      </div>
      <p className="text-xs text-text-faint">Your split applies to the {fee.creatorPct}% creator share.</p>
      {!isDefault && (
        <p className="text-xs text-text-faint">
          {isV2
            ? "Active from launch."
            : "Scheduled: starts 7 days after launch. Until then 100% of the creator share goes to you."}
        </p>
      )}
    </div>
  );
}

// The live fee split, read from the deployed FeeConfig — never the string "read
// live from FeeConfig" in place of the value (Phase 1). Three honest states:
// resolved → the numbers; loading → a skeleton; configured-but-failed / unset →
// a plain reason, so a failed read never masquerades as a value.
function FeeSplitValue({
  split,
  loading,
  configured,
}: {
  split?: { creatorPct: number; platformPct: number; referrerPct: number };
  loading?: boolean;
  configured?: boolean;
}) {
  if (split) {
    return (
      <span>
        {split.creatorPct}% creator · {split.platformPct}% platform · {split.referrerPct}% referrer
      </span>
    );
  }
  if (loading) return <span className="inline-block h-4 w-40 animate-pulse rounded bg-surface-raised align-middle" />;
  return (
    <span className="text-text-faint">
      {configured ? "couldn’t read FeeConfig — retry" : "FeeConfig not configured"}
    </span>
  );
}

// String form of the same for the blunt confirm modal (ConfirmRow takes a string).
function feeSplitText(
  split?: { creatorPct: number; platformPct: number; referrerPct: number },
  loading?: boolean,
  configured?: boolean,
): string {
  if (split) return `${split.creatorPct}% / ${split.platformPct}% / ${split.referrerPct}%`;
  if (loading) return "reading…";
  return configured ? "read failed" : "not configured";
}

// Skeleton that mirrors the asset-picker rows exactly, so the panel below the
// treasury toggle is never a bare near-black rectangle while reads are in flight
// (Phase 1 bug 3) and nothing shifts when the real rows land (Phase 3).
function AssetPickerSkeleton() {
  return (
    <div className="grid gap-2" aria-hidden>
      {[0, 1].map((i) => (
        <div key={i} className="flex items-center justify-between rounded-input border border-border px-3 py-2.5">
          <div className="space-y-1.5">
            <div className="h-3.5 w-16 animate-pulse rounded bg-surface-raised" />
            <div className="h-3 w-24 animate-pulse rounded bg-surface-raised" />
          </div>
          <div className="space-y-1.5 text-right">
            <div className="ml-auto h-3.5 w-16 animate-pulse rounded bg-surface-raised" />
            <div className="ml-auto h-3 w-12 animate-pulse rounded bg-surface-raised" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ── small shared bits ───────────────────────────────────────────────────────
function Field({
  label,
  hint,
  optional,
  children,
}: {
  label: string;
  hint?: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <label className="field-label mb-0">
          {label} {optional && <span className="text-text-faint">(optional)</span>}
        </label>
        {hint && <span className="text-xs text-text-faint">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function PrefixInput({
  prefix,
  value,
  onChange,
  placeholder,
}: {
  prefix: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex items-center rounded-input border border-border bg-bg focus-within:border-green">
      <span className="pl-3 text-sm text-text-faint">{prefix}</span>
      <input
        className="w-full bg-transparent px-1 py-2.5 text-sm text-text-primary placeholder:text-text-faint focus:outline-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

function PreviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="shrink-0 text-text-muted">{label}</span>
      <span className="min-w-0 break-words text-right font-medium text-text-primary">{children}</span>
    </div>
  );
}

function ConfirmRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="shrink-0 text-text-muted">{label}</span>
      <span className={cn("min-w-0 break-words text-right font-medium text-text-primary", mono && "font-mono")}>{value}</span>
    </div>
  );
}

function StepDot({ status }: { status: string }) {
  if (status === "success") return <span className="mt-0.5 text-green">✓</span>;
  if (status === "error") return <span className="mt-0.5 text-negative">✕</span>;
  // Lost = unknown outcome, not a failure — an amber question mark, never a red X.
  if (status === "lost") return <span className="mt-0.5 text-warning">?</span>;
  if (status === "pending" || status === "confirming")
    return <span className="mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-border border-t-green" />;
  return <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-border" />;
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card p-6 text-center">
      <h2 className="font-semibold text-text-primary">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">{children}</p>
    </div>
  );
}

function InlineNotice({ children, tone }: { children: React.ReactNode; tone?: "warning" }) {
  return (
    <p className={cn("note", tone === "warning" ? "note-warning" : "note-neutral")}>
      {children}
    </p>
  );
}
