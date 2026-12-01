import { NextResponse } from "next/server";
import { fetchHypeUsd } from "@/lib/hypePrice";

// HYPE/USD for Elysium — served from our origin so the client never hits CoinGecko/
// Pyth directly (CORS + rate limits), and the response is edge-cached. Returns
// `{ usd, source }` or `{ usd: null }` when no source resolves (UI then hides USD).
export const revalidate = 60;

export async function GET() {
  const r = await fetchHypeUsd();
  if (!r) {
    return NextResponse.json(
      { usd: null },
      { headers: { "cache-control": "public, max-age=30, s-maxage=30" } },
    );
  }
  return NextResponse.json(r, {
    headers: { "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300" },
  });
}
