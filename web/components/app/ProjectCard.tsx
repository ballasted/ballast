"use client";

import { useState } from "react";
import Link from "next/link";
import type { Project } from "@/hooks/useProjects";
import { useProjectMeta } from "@/hooks/useProjectMeta";
import { useDenylist } from "@/hooks/useDenylist";
import { useAssets } from "@/hooks/useAssets";
import { ipfsToGateway } from "@/lib/ipfs";
import { BackedByChip, PoolChips } from "@/components/app/LaunchChips";
import { Sparkline } from "@/components/app/Sparkline";
import { formatUsd, shortAddress } from "@/lib/format";
import { marketCapUsd, marketCapSupply } from "@/lib/market";
import { cn } from "@/lib/cn";
import { isPriorPinnedToken } from "@/components/app/token/ProtocolTokenNotice";
import { DEFAULT_CHAIN_ID, getChainConfig, tokenHref } from "@/lib/chains/registry";
import { ChainLogo } from "@/components/app/ChainLogo";

type BackingAssetView = { asset: `0x${string}` };

// THE card, for every token, everywhere (UI principles §5 — one card, one
// density, no exceptions for Featured/Trending/New/Ballasted/pinned rows).
// Five things, in this order: image, $TICKER + name, market cap, one backing
// chip, one state pill — plus a sixth, a live sparkline beside the market cap
// figure, added 2026-09-30 by explicit instruction overriding the "exactly
// five" rule for this one case (Top Movers already had the same real data;
// this just brings it to every card).
export function ProjectCard({ project }: { project: Project }) {
  const { symbol, name, backing, token, metadataURI, hasPool, marketPriceUsd, quoteAssets, chainId } = project;
  const offDefaultChain = chainId !== DEFAULT_CHAIN_ID;
  const chainLabel = getChainConfig(chainId).name;
  const { meta } = useProjectMeta(metadataURI);
  // Denylisted tokens still appear (ticker + address, still link to the token
  // page) but their project-supplied metadata is withheld — no logo, no name.
  const { isDenied } = useDenylist();
  const denied = isDenied(token);
  const shownMeta = denied ? undefined : meta;
  const logo = ipfsToGateway(shownMeta?.logo);

  // Backing chip's symbol is resolved by ADDRESS against the live AssetRegistry
  // (same check the create flow and CLAUDE.md rule 14 require) — never by
  // trusting a claimed ticker string, so an impostor token can't borrow a real
  // asset's mark just by matching its symbol.
  const { assets: registry, isLoading: registryLoading } = useAssets();
  const backingAsset = (backing?.assets as unknown as BackingAssetView[] | undefined)?.[0];

  const mcap1e18 = marketCapUsd(marketPriceUsd, marketCapSupply(backing?.totalSupply));
  // A formerly-pinned protocol token (e.g. $BALLAST v1 after v2 relaunches)
  // stays a normal card, no separate row — but the state pill it already has
  // is the one slot the "exactly five things" rule leaves for a status word,
  // so this reuses it rather than adding a sixth element.
  const migrated = isPriorPinnedToken(token);

  return (
    <Link href={tokenHref(token, chainId)} className="card card-hover group flex h-full flex-col overflow-hidden">
      <CardMedia logo={logo} symbol={symbol} chainId={offDefaultChain ? chainId : undefined} chainLabel={offDefaultChain ? chainLabel : undefined} />

      <div className="flex flex-1 flex-col p-4">
        <div className="min-w-0">
          <span className="truncate font-semibold text-text-primary">{symbol ?? shortAddress(token)}</span>
          <p className="truncate text-sm text-text-muted">{denied ? "Metadata withheld" : (name ?? shortAddress(token))}</p>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="figure-primary text-lg tabular-nums">
            {mcap1e18 !== undefined ? formatUsd(mcap1e18, { compact: true }) : "—"}
          </div>
          <Sparkline token={token} width={56} height={24} />
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <BackedByChip backingAsset={backingAsset?.asset} registry={registry} registryLoaded={!registryLoading} />
            <PoolChips quoteAssets={quoteAssets} registry={registry} registryLoaded={!registryLoading} compact />
          </span>
          <span className={cn("chip shrink-0", !migrated && hasPool ? "chip-accent" : "chip-neutral")}>
            {migrated ? "v1 · migrated" : hasPool ? "Graduated" : "On curve"}
          </span>
        </div>
      </div>
    </Link>
  );
}

// Media band: the project logo, full-bleed, nothing overlaid on it. Falls back
// to a branded initials plate when there's no image (or it fails / is
// withheld), so a card is never a broken image and never a bare grey box.
function CardMedia({ logo, symbol, chainId, chainLabel }: { logo?: string; symbol?: string; chainId?: number; chainLabel?: string }) {
  const [failed, setFailed] = useState(false);
  const showImg = Boolean(logo) && !failed;
  return (
    <div className="relative aspect-square w-full overflow-hidden border-b border-border bg-surface-raised">
      {chainLabel ? (
        <span className="absolute left-2 top-2 z-10 chip chip-neutral bg-bg/80 backdrop-blur">
          {chainId !== undefined ? <ChainLogo chainId={chainId} size={12} /> : null}
          {chainLabel}
        </span>
      ) : null}
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logo}
          alt=""
          aria-hidden
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <span className="select-none font-serif text-4xl font-semibold tracking-tight text-bone/55">
            {(symbol || "•").slice(0, 3).toUpperCase()}
          </span>
        </div>
      )}
    </div>
  );
}
