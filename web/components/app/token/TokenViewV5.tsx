"use client";

import { useEffect, useState } from "react";
import { type Address } from "viem";
import { usePublicClient, useReadContract } from "wagmi";
import { erc20Abi, ballastTokenAbi } from "@/lib/abis";
import { ballastFactoryV5Abi, feeRouterV5Abi } from "@/lib/abisV5";
import { ELYSIUM_CHAIN_ID, getChainConfig } from "@/lib/chains/registry";
import { poolKeyForToken, poolId as computePoolId, tokenIsCurrency0, tokenPriceInQuote } from "@/lib/pool";
import { readElysiumPoolState } from "@/lib/elysiumQuote";
import { useProjectMeta } from "@/hooks/useProjectMeta";
import { ipfsToGateway } from "@/lib/ipfs";
import { SwapPanelV5 } from "@/components/app/SwapPanelV5";
import { LimitOrderPanel } from "@/components/app/LimitOrderPanel";
import { ChainLogo } from "@/components/app/ChainLogo";
import { useHypeUsd } from "@/hooks/useHypeUsd";
import { useNow } from "@/hooks/useNow";
import { TokenStatRow } from "@/components/app/token/TokenStatRow";
import { PriceChart } from "@/components/app/token/PriceChart";
import { AssetDisc } from "@/components/app/AssetDisc";
import { ProjectLinks } from "@/components/app/ProjectLinks";
import { MotionSection } from "@/components/app/MotionSection";
import { Card } from "@/components/ui/Card";
import { AddressPill } from "@/components/ui/AddressPill";
import { Tag } from "@/components/ui/Tag";
import { DeltaText } from "@/components/ui/DeltaText";
import { shortAddress, formatUsd, formatSmallUsd } from "@/lib/format";
import { marketCapUsd, marketCapSupply } from "@/lib/market";

// Gen-5 (Elysium) token page. No treasury / backing (gen-5 has neither). Shows
// identity, price (from pool state), swap, limit orders, the creator-fee split, and
// the protocol-share disclosure.
export function TokenViewV5({ token, chainId = ELYSIUM_CHAIN_ID }: { token: Address; chainId?: number }) {
  const chainCfg = getChainConfig(chainId);
  const CHAIN_ID = chainId;
  const FACTORY_ADDRESS = chainCfg.addresses.factory;
  const HOOK_ADDRESS = chainCfg.addresses.hook;
  const WETH_ADDRESS = chainCfg.addresses.wrappedNative; // WHYPE on Elysium
  const POOL_MANAGER_ADDRESS = chainCfg.addresses.poolManager;

  const publicClient = usePublicClient({ chainId: CHAIN_ID });

  const { data: symbol } = useReadContract({ address: token, abi: erc20Abi, functionName: "symbol", chainId: CHAIN_ID });
  const { data: name } = useReadContract({ address: token, abi: erc20Abi, functionName: "name", chainId: CHAIN_ID });
  const { data: metadataURI } = useReadContract({
    address: token,
    abi: ballastTokenAbi,
    functionName: "metadataURI",
    chainId: CHAIN_ID,
  });
  const { data: graduated } = useReadContract({
    address: FACTORY_ADDRESS,
    abi: ballastFactoryV5Abi,
    functionName: "graduated",
    args: [token],
    chainId: CHAIN_ID,
    query: { enabled: Boolean(FACTORY_ADDRESS) },
  });
  const { data: swapFeeBps } = useReadContract({
    address: FACTORY_ADDRESS,
    abi: ballastFactoryV5Abi,
    functionName: "swapFeeBpsOf",
    args: [token],
    chainId: CHAIN_ID,
    query: { enabled: Boolean(FACTORY_ADDRESS) },
  });
  const { data: launchIdPlus1 } = useReadContract({
    address: FACTORY_ADDRESS,
    abi: ballastFactoryV5Abi,
    functionName: "launchIdOf",
    args: [token],
    chainId: CHAIN_ID,
    query: { enabled: Boolean(FACTORY_ADDRESS) },
  });
  const { data: launchRow } = useReadContract({
    address: FACTORY_ADDRESS,
    abi: ballastFactoryV5Abi,
    functionName: "launches",
    args: [launchIdPlus1 && (launchIdPlus1 as bigint) > 0n ? (launchIdPlus1 as bigint) - 1n : 0n],
    chainId: CHAIN_ID,
    query: { enabled: Boolean(FACTORY_ADDRESS && launchIdPlus1 && (launchIdPlus1 as bigint) > 0n) },
  });
  const feeRouter = launchRow ? (launchRow as readonly Address[])[1] : undefined;

  const meta = useProjectMeta(typeof metadataURI === "string" ? metadataURI : undefined);
  const logo = meta.meta?.logo ? ipfsToGateway(meta.meta.logo) : undefined;

  // Pool price via extsload.
  const [priceWhype, setPriceWhype] = useState<bigint | undefined>();
  const [hasPool, setHasPool] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const whype = WETH_ADDRESS;
    const manager = POOL_MANAGER_ADDRESS;
    if (!publicClient || !HOOK_ADDRESS || !whype || !manager) return;
    const key = poolKeyForToken(token, whype, HOOK_ADDRESS);
    if (!key) return;
    const pid = computePoolId(key);
    // Retry a few times: a cold/rate-limited RPC (or a transient proxy error right
    // after a dev-compile) can fail the first extsload; a graduated pool always has
    // a readable slot0, so a null/throw here is treated as "not yet", not "no pool".
    (async () => {
      for (let attempt = 0; attempt < 5 && !cancelled; attempt++) {
        try {
          const state = await readElysiumPoolState(publicClient, manager, pid);
          if (cancelled) return;
          if (state) {
            setHasPool(true);
            setPriceWhype(tokenPriceInQuote(state.sqrtPriceX96, tokenIsCurrency0(token, whype), 18));
            return;
          }
        } catch {
          /* transient — retry */
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [publicClient, token]);

  const sym = (symbol as string) || "TOKEN";
  const nm = typeof name === "string" ? name : undefined;
  const creator = launchRow ? (launchRow as readonly Address[])[2] : undefined;

  // USD from the live WHYPE pool price × HYPE/USD — the gen-5 analogue of gen-4's
  // (pool price × ETH/USD). Elysium's HYPE is Hyperliquid's bridged HYPE, so this is
  // a real price; the ETH price is NEVER used, and USD is omitted (→ "—") if HYPE/USD
  // can't resolve. Market cap uses the same marketCapUsd/marketCapSupply helpers as
  // Robinhood, so the two chains compute identically.
  const hype = useHypeUsd();
  const now = useNow();
  const priceUsd1e18 =
    priceWhype !== undefined && hype.usd1e18 !== undefined ? (priceWhype * hype.usd1e18) / 10n ** 18n : undefined;
  const headerMcap = marketCapUsd(priceUsd1e18, marketCapSupply(undefined));
  const headerPriceUsd = priceUsd1e18 !== undefined ? Number(priceUsd1e18) / 1e18 : undefined;

  return (
    <div className="space-y-4">
      {/* ── Header — same structure as the Robinhood token page. ── */}
      <MotionSection>
        <Card className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div className="h-[76px] w-[76px] shrink-0 overflow-hidden rounded-card-lg border border-hairline bg-bg">
              <AssetDisc src={logo} symbol={sym} size={76} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h1 className="truncate font-serif text-display-sm text-text-primary">{sym || shortAddress(token)}</h1>
                {nm ? <span className="truncate text-ui-md text-text-muted">{nm}</span> : null}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {creator ? <AddressPill address={creator} prefix="by" /> : null}
                <Tag tone={hasPool ? "green" : "neutral"}>{hasPool ? "Graduated" : "Live"}</Tag>
                <span className="chip chip-accent">
                  <ChainLogo chainId={chainId} size={13} />
                  {chainCfg.label || chainCfg.name}
                </span>
                <AddressPill address={token} />
                <ProjectLinks meta={meta.meta} variant="row" />
              </div>
            </div>
          </div>

          <div className="shrink-0 sm:text-right">
            <div className="text-ui-xs text-text-muted">Market cap</div>
            <div className="text-display-sm font-semibold tabular-nums text-text-primary">
              {headerMcap !== undefined ? formatUsd(headerMcap, { compact: true }) : "—"}
            </div>
            <div className="mt-1 flex items-center gap-2 tabular-nums sm:justify-end">
              <span className="text-ui-sm text-text-secondary">
                {headerPriceUsd !== undefined ? formatSmallUsd(headerPriceUsd) : "—"}
              </span>
              {/* 24h change needs the indexer (no GeckoTerminal slug for Elysium yet) → "—". */}
              <DeltaText value={undefined} suffix="% 24h" className="text-ui-sm" />
            </div>
          </div>
        </Card>
      </MotionSection>

      {/* ── Stat strip — same component as Robinhood. Gen-5 has no treasury, so backing
          reads "not ballasted"; 24h/volume/liquidity/holders need the indexer and
          degrade to "—" until it's live (no broken layout). ── */}
      <MotionSection>
        <TokenStatRow
          priceUsd1e18={priceUsd1e18}
          ballasted={false}
          backingPerToken1e18={undefined}
          change24hPct={undefined}
          volume24hUsd={undefined}
          liquidityUsd={undefined}
          holdersCount={undefined}
          now={now}
          marketFetchedAt={undefined}
        />
      </MotionSection>

      {/* ── Chart + trade panel, side by side — same layout as Robinhood. The chart
          carries the USD / HYPE toggle; candles need the indexer, so it shows the live
          price until then. ── */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <MotionSection>
          <PriceChart token={token} quoteSymbol={chainCfg.nativeSymbol} quoteUsdPrice={hype.usd} livePriceUsd={headerPriceUsd} />
        </MotionSection>

        <div className="space-y-4 lg:sticky lg:top-20">
          <MotionSection>
            {hasPool ? (
              <SwapPanelV5 token={token} symbol={sym} hasPool={hasPool} chainId={CHAIN_ID} />
            ) : (
              <section className="card p-5 text-sm text-text-muted">
                This token has not graduated yet — no pool to trade against.
              </section>
            )}
          </MotionSection>
        </div>
      </div>

      {/* ── Gen-5 extras, styled like Robinhood sections, below the trade panel. ── */}
      <MotionSection>
        <section className="card flex items-center justify-between p-5">
          <div className="section-label">Swap fee</div>
          <div className="text-right">
            <div className="font-mono text-sm text-text-primary">
              {swapFeeBps !== undefined ? `${Number(swapFeeBps) / 100}%` : "—"}
            </div>
            <div className="text-xs text-text-faint">Fixed forever at launch</div>
          </div>
        </section>
      </MotionSection>

      {hasPool ? (
        <MotionSection>
          <LimitOrderPanel token={token} symbol={sym} chainId={CHAIN_ID} />
        </MotionSection>
      ) : null}

      {feeRouter ? (
        <MotionSection>
          <FeeSplit feeRouter={feeRouter} chainId={CHAIN_ID} />
        </MotionSection>
      ) : null}

      {/* protocol-share disclosure — exact required wording */}
      <p className="note note-neutral text-xs">
        On Elysium, the protocol share accrues to the Ballast Safe (2-of-3) and is used
        for $BALLAST buyback &amp; burn once the bridge is live.
      </p>
    </div>
  );
}

function FeeSplit({ feeRouter, chainId }: { feeRouter: Address; chainId: number }) {
  const base = { address: feeRouter, abi: feeRouterV5Abi, chainId } as const;
  const { data: creatorBps } = useReadContract({ ...base, functionName: "creatorBps" });
  const { data: buybackBps } = useReadContract({ ...base, functionName: "buybackBps" });
  const { data: rewardsBps } = useReadContract({ ...base, functionName: "rewardsBps" });
  const pct = (b: unknown) => (b === undefined ? "—" : `${Number(b) / 100}%`);
  return (
    <section className="card space-y-2 p-5">
      <div className="section-label">Creator fee split</div>
      <Row label="Creator" value={pct(creatorBps)} />
      <Row label="Buyback & burn" value={pct(buybackBps)} />
      <Row label="Rewards" value={pct(rewardsBps)} />
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-text-muted">{label}</span>
      <span className="text-text-secondary">{value}</span>
    </div>
  );
}
