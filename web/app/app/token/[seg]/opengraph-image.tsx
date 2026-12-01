import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Address } from "viem";
import { getOgTokenData } from "@/lib/ogTokenData";
import { formatBackingPerToken } from "@/lib/format";
import { isRetiredToken, isHiddenToken } from "@/lib/contracts";

// Per-token link-preview card. Most people meet a token as a shared link before
// they ever see the page, so this is the real first impression. It shows only what
// can be verified on-chain — ticker, name, live price, backing per token (or "not
// ballasted") — plus the keel mark, in the same palette and layout language as the
// app. Flat: no gradient, no glow (design bar) — hierarchy carries it.
//
// It reads live chain state (getOgTokenData), so it's cached briefly rather than on
// every scrape; a preview is allowed to be a few minutes stale.
export const runtime = "nodejs";
export const revalidate = 300;

export const alt = "BALLAST token — live backing per token";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Palette — literal hex (satori can't read CSS variables), mirrored from
// tailwind.config.ts so the card matches the app exactly.
const C = {
  bg: "#050A06",
  card: "#0E1410",
  border: "rgba(34,201,58,0.16)",
  green: "#22C93A",
  greenDeep: "#0F2A14",
  bone: "#F5F3EC",
  boneMuted: "rgba(245,243,236,0.35)",
  textPrimary: "#F5F3EC",
  faint: "rgba(245,243,236,0.18)",
  // Soft depth for the link-preview surface — a patina glow top-right and a deep
  // pool bottom-left. Subtle on purpose: hierarchy still carries the card.
  glow: "radial-gradient(1120px 560px at 88% -14%, rgba(34,201,58,0.15), rgba(34,201,58,0) 60%), radial-gradient(760px 520px at -10% 116%, rgba(15,42,20,0.9), rgba(15,42,20,0) 58%)",
  rule: "linear-gradient(90deg, rgba(34,201,58,0.45), rgba(34,201,58,0.05) 52%, rgba(34,201,58,0))",
};

// This is the OG for the BARE /app/token/<address> route (default chain, gen-4),
// where the single `[seg]` segment IS the token address. Chain-scoped tokens live
// at /app/token/<chain>/<address> (the nested [seg]/[address] route) which has no
// per-token OG — they get the generic site card, exactly as before this merge.
export default async function Image({ params }: { params: Promise<{ seg: string }> }) {
  try {
    return await renderCard(params);
  } catch {
    // Render itself is what "never throws" doesn't cover (getOgTokenData already
    // degrades gracefully) — a satori/font failure still can. Fall back to the
    // static site-wide card rather than a broken link preview.
    const fallback = await readFile(join(process.cwd(), "public", "og.png"));
    return new Response(new Uint8Array(fallback), {
      headers: { "content-type": "image/png" },
    });
  }
}

async function renderCard(params: Promise<{ seg: string }>) {
  const { seg: address } = await params;
  const isAddr = /^0x[0-9a-fA-F]{40}$/.test(address);
  // Hidden (test/smoke) tokens never get a share card — skip the reads and render
  // a neutral card with no ticker, name, or figures.
  const hidden = isAddr && isHiddenToken(address as Address);
  const data = isAddr && !hidden
    ? await getOgTokenData(address as Address)
    : { found: false, denied: false, ballasted: false };

  const retired = isAddr && isRetiredToken(address as Address);
  const ticker = hidden ? "BALLAST" : data.symbol ? (data.symbol.startsWith("$") ? data.symbol : `$${data.symbol}`) : "BALLAST";
  const name = hidden
    ? "Token not available"
    : retired
    ? "Retired — migrated to $BALLAST v2"
    : data.found
      ? data.denied
        ? "Metadata withheld"
        : (data.name ?? "Unnamed project")
      : "Token not found on Robinhood Chain";
  const price = data.priceUsd1e18 !== undefined ? formatBackingPerToken(data.priceUsd1e18) : "—";
  // Backing slot: the figure when ballasted, "Not ballasted" when it's a real token
  // with no treasury, and a neutral "—" when the address isn't a BALLAST token at all
  // (asserting "not ballasted" for a nonexistent token would be a false claim).
  const backing =
    data.ballasted && data.backingPerToken1e18 !== undefined
      ? formatBackingPerToken(data.backingPerToken1e18)
      : data.found
        ? "Not ballasted"
        : "—";

  return new ImageResponse(
    (
      <div
        style={{
          position: "relative",
          overflow: "hidden",
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: C.bg,
          backgroundImage: C.glow,
          padding: 64,
          fontFamily: "sans-serif",
        }}
      >
        {/* Oversized keel watermark bleeding off the bottom-right — texture, not a
            second logo. Absolute, so the three content rows keep their spacing. */}
        <svg width="560" height="560" viewBox="0 0 24 24" fill="none" style={{ position: "absolute", right: -72, bottom: -104, opacity: 0.05 }}>
          <path d="M3 7h18" stroke={C.green} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M12 7v6m0 0l-4 4h8l-4-4z" stroke={C.green} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
        </svg>

        {/* Header — keel mark + wordmark, and a backing-status pill on the right. */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none">
              <path d="M3 7h18" stroke={C.green} strokeWidth="2" strokeLinecap="round" />
              <path
                d="M12 7v6m0 0l-4 4h8l-4-4z"
                stroke={C.green}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
            <span style={{ fontSize: 34, fontWeight: 600, letterSpacing: 6, color: C.bone }}>BALLAST</span>
          </div>
          {/* The pill flags the positive, verified state only — a green glance-signal
              that this token has an on-chain treasury behind it. An unbacked or
              unknown token carries no pill; its backing slot below already says so,
              so the two states read differently without repeating a label. */}
          {retired ? (
            <div
              style={{
                display: "flex",
                fontSize: 24,
                fontWeight: 600,
                letterSpacing: 2,
                padding: "12px 24px",
                borderRadius: 999,
                backgroundColor: C.card,
                border: "1px solid rgba(245,243,236,0.12)",
                color: C.boneMuted,
              }}
            >
              RETIRED
            </div>
          ) : data.ballasted ? (
            <div
              style={{
                display: "flex",
                fontSize: 24,
                fontWeight: 600,
                letterSpacing: 2,
                padding: "12px 24px",
                borderRadius: 999,
                backgroundColor: C.greenDeep,
                border: "1px solid rgba(34,201,58,0.3)",
                color: C.green,
              }}
            >
              BALLASTED
            </div>
          ) : null}
        </div>

        {/* Identity — ticker large, name beneath. */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <span
            style={{
              fontSize: 148,
              fontWeight: 700,
              letterSpacing: -4,
              color: C.bone,
              lineHeight: 1,
            }}
          >
            {ticker}
          </span>
          <span
            style={{
              fontSize: 42,
              color: C.boneMuted,
              marginTop: 16,
              maxWidth: 1000,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {name}
          </span>
        </div>

        {/* Figures — a divider, then price and backing (or the not-ballasted note),
            with the domain on the far right. Every value uses the same formatter, so
            decimals line up. */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", height: 2, backgroundImage: C.rule, marginBottom: 28 }} />
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 72 }}>
              <Stat label="PRICE" value={price} muted={price === "—"} />
              {retired ? (
                <Stat label="STATUS" value="Retired" muted />
              ) : data.ballasted ? (
                <Stat label="BACKING / TOKEN" value={backing} accent />
              ) : (
                <Stat label="BACKING" value={backing} muted />
              )}
            </div>
            <span style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 26, color: C.faint, letterSpacing: 1 }}>
              <span style={{ display: "flex", width: 8, height: 8, borderRadius: 999, backgroundColor: C.green }} />
              ballasted.fun
            </span>
          </div>
        </div>
      </div>
    ),
    size,
  );
}

function Stat({
  label,
  value,
  accent,
  muted,
}: {
  label: string;
  value: string;
  accent?: boolean;
  muted?: boolean;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <span style={{ display: "flex", fontSize: 24, letterSpacing: 3, color: C.faint }}>{label}</span>
      <span
        style={{
          display: "flex",
          fontSize: 60,
          fontWeight: 600,
          marginTop: 8,
          color: accent ? C.green : muted ? C.boneMuted : C.textPrimary,
        }}
      >
        {value}
      </span>
    </div>
  );
}
