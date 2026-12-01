// Mobile screenshots: Elysium CLSM token page, a Robinhood token page, and Discover.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.SHOT_BASE || "http://localhost:3123";
const OUT = "docs/screenshots/elysium-parity";
mkdirSync(OUT, { recursive: true });

const CLSM = "0xF920B6efc64d7728d7d2325bDdF4bDccfD81023E";
const BALLAST = "0x069a260370C61d91bd3e9842d81D378F9750F7F3";

const shots = [
  { name: "elysium-token-CLSM", url: `/app/token/elysium/${CLSM}` },
  { name: "robinhood-token-BALLAST", url: `/app/token/${BALLAST}` },
  { name: "discover", url: `/app/discover` },
];

async function run() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
  for (const s of shots) {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`[${s.name}] pageerror:`, e.message));
    await page.goto(BASE + s.url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(6000); // let on-chain reads + HYPE price resolve
    await page.screenshot({ path: `${OUT}/${s.name}.png`, fullPage: true });
    console.log("saved", s.name);
    await page.close();
  }
  await browser.close();
}
run().catch((e) => { console.error(e); process.exit(1); });
