// Standalone screenshot driver for the multichain Create page. Runs against a
// local `next start` (appKit disabled so the injected mock wallet binds directly).
// Reads go through the app's /api/rpc proxy to the real chains, so only the connect
// handshake is mocked. Usage: node scripts/createScreens.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.SHOT_BASE || "http://localhost:3123";
const OUT = "docs/screenshots/multichain-create";
mkdirSync(OUT, { recursive: true });

// Minimal EIP-1193 + EIP-6963 wallet. Chain id is injected per-page so wagmi sees
// the right network with no "wrong network" banner.
const WALLET = `
(() => {
  const ADDR = "0x9C3a1111111111111111111111111111111111aB";
  const CHAIN_HEX = window.__MOCK_CHAIN_HEX__ || "0x1237";
  let connected = false;
  let chainId = CHAIN_HEX;
  const subs = {};
  const emit = (e, a) => (subs[e] || []).forEach((cb) => cb(a));
  const provider = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      switch (method) {
        case "eth_chainId": return chainId;
        case "net_version": return String(parseInt(chainId, 16));
        case "eth_accounts": return connected ? [ADDR] : [];
        case "eth_requestAccounts": connected = true; emit("accountsChanged", [ADDR]); return [ADDR];
        case "wallet_switchEthereumChain": chainId = params[0].chainId; emit("chainChanged", chainId); return null;
        case "wallet_addEthereumChain": return null;
        case "wallet_getCapabilities": return {};
        case "eth_getBalance": return "0x56bc75e2d63100000"; // 100
        case "personal_sign": case "eth_signTypedData_v4": return "0x" + "11".repeat(65);
        default: return null;
      }
    },
    on: (e, cb) => { (subs[e] = subs[e] || []).push(cb); },
    removeListener: (e, cb) => { subs[e] = (subs[e] || []).filter((x) => x !== cb); },
  };
  const info = { uuid: "11111111-1111-1111-1111-111111111111", name: "Mock Wallet", icon: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", rdns: "fun.ballasted.mock" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  window.ethereum = provider;
  announce();
})();
`;

const CHAINS = [
  { key: "robinhood", net: "4663", hex: "0x1237", connect: true },
  { key: "elysium", net: "99901", hex: "0x1860d", connect: false },
  { key: "bnb", net: "56", hex: "0x38", connect: false },
  { key: "solana", net: "solana", hex: "0x1237", connect: false },
];

async function run() {
  const browser = await chromium.launch();
  for (const c of CHAINS) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    await ctx.addInitScript(`window.__MOCK_CHAIN_HEX__ = ${JSON.stringify(c.hex)};`);
    await ctx.addInitScript(`try { window.localStorage.setItem("ballast.activeNetwork", ${JSON.stringify(c.net)}); } catch (e) {}`);
    await ctx.addInitScript(WALLET);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`  [${c.key}] pageerror:`, e.message));
    await page.goto(`${BASE}/app/create`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);

    if (c.connect) {
      // Fill a valid form, pick "No treasury", connect the wallet → launch enabled.
      await fill(page, "Acme Treasury Index", "Harbor Index");
      await fill(page, "ACME", "HRBR");
      await fill(page, "What is this project, and what does its treasury hold?", "A community index of tokenized treasuries.");
      await clickText(page, "No treasury");
      await page.waitForTimeout(500);
      await clickButton(page, "Connect wallet");
      await page.waitForTimeout(1500);
      await acceptTerms(page);
      await page.waitForTimeout(2500);
    }

    await page.screenshot({ path: `${OUT}/create-${c.key}.png`, fullPage: true });
    console.log(`saved create-${c.key}.png`);
    await ctx.close();
  }
  await browser.close();
}

async function fill(page, placeholder, value) {
  const el = page.locator(`[placeholder="${placeholder}"]`).first();
  if (await el.count()) { await el.fill(value).catch(() => {}); }
}
async function clickText(page, text) {
  const el = page.getByText(text, { exact: true }).first();
  if (await el.count()) await el.click().catch(() => {});
}
async function clickButton(page, name) {
  const el = page.getByRole("button", { name }).first();
  if (await el.count()) await el.click().catch(() => {});
}
async function acceptTerms(page) {
  const accept = page.getByRole("button", { name: "Accept and continue" });
  if (!(await accept.isVisible().catch(() => false))) return;
  for (let r = 0; r < 15 && !(await accept.isEnabled().catch(() => false)); r++) {
    const boxes = page.getByRole("checkbox");
    const n = await boxes.count();
    for (let i = 0; i < n; i++) { await boxes.nth(i).click({ force: true }).catch(() => {}); }
    await page.waitForTimeout(300);
  }
  await accept.click().catch(() => {});
}

run().catch((e) => { console.error(e); process.exit(1); });
