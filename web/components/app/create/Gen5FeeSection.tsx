"use client";

import { cn } from "@/lib/cn";

export type Gen5Split = { creatorPct: number; buybackPct: number; rewardsPct: number };

// Gen-5 (Elysium/BNB-style) fee section — the creator-picked swap fee (1–10%,
// FIXED FOREVER at launch, which the deployed hook requires) plus the FeeRouterV5
// 3-bucket split (creator / buyback&burn / rewards, summing to 100). Same visual
// style as the rest of the create page (card + section-label + inputs). Replaces
// the gen-4 FeeRouter bucket UI on chains whose contracts support creator fees.
export function Gen5FeeSection({
  feePct,
  onFeePct,
  split,
  onSplit,
  quoteSymbol,
}: {
  feePct: number;
  onFeePct: (n: number) => void;
  split: Gen5Split;
  onSplit: (s: Gen5Split) => void;
  quoteSymbol: string;
}) {
  const sum = split.creatorPct + split.buybackPct + split.rewardsPct;
  const ok = sum === 100;
  return (
    <section className="card space-y-4 p-5">
      <div className="section-label">Swap fee &amp; split</div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-text-muted">Swap fee</span>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={1}
            max={10}
            step={1}
            className="input w-20 text-right"
            value={feePct}
            onChange={(e) => onFeePct(Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 0))))}
          />
          <span className="text-text-muted">%</span>
        </div>
      </div>
      <p className="note note-warning text-xs">
        The swap fee is fixed forever at launch. It cannot be changed afterwards.
      </p>

      <div className="space-y-3 border-t border-border pt-3">
        <SplitRow label="Creator" value={split.creatorPct} onChange={(v) => onSplit({ ...split, creatorPct: v })} />
        <SplitRow label="Buyback & burn" value={split.buybackPct} onChange={(v) => onSplit({ ...split, buybackPct: v })} />
        <SplitRow label="Rewards" value={split.rewardsPct} onChange={(v) => onSplit({ ...split, rewardsPct: v })} />
        <div className={cn("flex justify-between text-xs", ok ? "text-text-faint" : "text-negative")}>
          <span>Total</span>
          <span className="font-mono">{sum}%</span>
        </div>
      </div>
      <p className="text-xs text-text-faint">
        Your creator fees route to a FeeRouter contract that splits them on-chain by these
        percentages. Rewards are paid in {quoteSymbol}.
      </p>
    </section>
  );
}

function SplitRow({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-text-muted">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          className="input w-20 text-right"
          value={value}
          onChange={(e) => onChange(Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))}
        />
        <span className="text-text-muted">%</span>
      </div>
    </div>
  );
}

// A section that's not available on the current chain — same card layout, disabled,
// with the required "Not on this chain yet" label. Used to keep the create page's
// shape identical on every chain without faking an unsupported feature.
export function NotOnThisChain({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <section className="card space-y-2 p-5 opacity-60" aria-disabled="true">
      <div className="flex items-center justify-between">
        <div className="section-label">{title}</div>
        <span className="chip chip-neutral">Not on this chain yet</span>
      </div>
      {children ? <p className="text-xs text-text-faint">{children}</p> : null}
    </section>
  );
}
