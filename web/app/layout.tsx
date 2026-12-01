import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SAME_AS, X_HANDLE } from "@/lib/links";
import "./globals.css";

// Fonts are SELF-HOSTED from files committed in ./fonts (next/font/local), NOT
// fetched from Google at build time. `next/font/google` makes a build-time request
// to Google Fonts, which fails on CI/Vercel when that fetch is blocked or flaky
// (the loader throws "Cannot read properties of null (reading '1')" parsing an empty
// response). Shipping the woff2 files removes that network dependency entirely while
// keeping the exact same families + CSS variables. The files are the Fontsource
// variable builds (wght axis), so every weight we used still resolves.
//
// Single UI typeface sitewide (Space Grotesk) — the display serif register (Playfair
// Display) is retired; `--font-display` now points at the same family so any lingering
// `font-serif` usage still resolves instead of silently falling back to a system serif.
const sans = localFont({
  src: "./fonts/SpaceGrotesk.woff2",
  weight: "300 700",
  variable: "--font-sans",
  display: "swap",
});
// Same family, second instance so `--font-display` (the token `font-serif` still
// resolves to in tailwind.config.ts) points at Space Grotesk too.
const display = localFont({
  src: "./fonts/SpaceGrotesk.woff2",
  weight: "300 700",
  variable: "--font-display",
  display: "swap",
});
const mono = localFont({
  src: "./fonts/JetBrainsMono.woff2",
  weight: "100 800",
  variable: "--font-mono",
  display: "swap",
});

// ROOT LAYOUT — html/body only. Deliberately contains NO web3 providers.
// Wallet providers must wrap ONLY the /app segment (app/app/layout.tsx), so a
// marketing visitor never downloads the web3 bundle before reading a word.
// This is a hard rule from CLAUDE.md and build-spec §8.

const SITE_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://ballasted.fun";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "BALLAST — Launch with something underneath",
    template: "%s · BALLAST",
  },
  description:
    "A launchpad on Robinhood Chain where projects can hold a treasury of tokenized real-world assets — and anyone can see exactly how much, per token, live.",
  openGraph: {
    title: "Ballast — Launch against real stocks",
    description:
      "Token launchpad on Robinhood Chain. Stock pairs, stock treasury, opens at 1 ETH.",
    url: SITE_URL,
    siteName: "Ballast",
    images: [{ url: "/og.png", width: 1200, height: 630 }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    site: X_HANDLE,
    title: "Ballast — Launch against real stocks",
    description:
      "Token launchpad on Robinhood Chain. Stock pairs, stock treasury, opens at 1 ETH.",
    images: ["/og.png"],
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#050A06",
  width: "device-width",
  initialScale: 1,
  // Let content extend under the notch/home-indicator so env(safe-area-inset-*)
  // resolves to real values — the app's bottom nav relies on it (Phase 1 bug 4).
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Organization schema so search engines associate our X + Telegram profiles with
  // the project (sameAs). Static JSON — no web3, keeps the marketing bundle clean.
  const orgJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "BALLAST",
    url: SITE_URL,
    sameAs: SAME_AS,
  };
  return (
    <html lang="en" className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}
