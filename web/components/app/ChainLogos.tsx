// Inline brand logos for the network picker — self-contained SVG (no external
// asset fetch, no extra network request), each at a given pixel size. Used by the
// NetworkPicker so every network shows its own mark.

export function SolanaLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden role="img">
      <defs>
        <linearGradient id="bl-sol" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#9945FF" />
          <stop offset="100%" stopColor="#14F195" />
        </linearGradient>
      </defs>
      {/* three slanted bars, the Solana mark */}
      <path
        fill="url(#bl-sol)"
        d="M28 40h72l-16 16H12zM28 72h72l-16 16H12zM28 8h72L84 24H12z"
      />
    </svg>
  );
}

export function BnbLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden role="img">
      {/* Binance/BNB diamond mark */}
      <g fill="#F3BA2F">
        <path d="M64 16l16 16-16 16-16-16z" />
        <path d="M32 48l16 16-16 16-16-16z" />
        <path d="M96 48l16 16-16 16-16-16z" />
        <path d="M64 80l16 16-16 16-16-16z" />
        <path d="M64 48l16 16-16 16-16-16z" />
      </g>
    </svg>
  );
}

/** A generic fallback glyph for a network with no brand SVG: a rounded square with
 *  the first letter, tinted. Keeps every picker row visually a "logo". */
export function ChainGlyph({ label, size = 16, color }: { label: string; size?: number; color?: string }) {
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center rounded-[4px] font-semibold"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.6),
        background: color ?? "var(--color-green-bg, rgba(52,199,123,0.18))",
        color: color ? "#0b0f0d" : "var(--color-green, #34c77b)",
      }}
    >
      {(label || "•").slice(0, 1).toUpperCase()}
    </span>
  );
}
