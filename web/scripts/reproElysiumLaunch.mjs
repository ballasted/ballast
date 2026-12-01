// Reproduce the Elysium (99901) connected launch flow to find where "can't confirm
// a launch" stops. Mock EIP-6963 wallet on chain 0x1863d; capture console + page errors.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.SHOT_BASE || "http://localhost:3123";
const OUT = "docs/screenshots/elysium-launch";
mkdirSync(OUT, { recursive: true });

const WALLET = `
(() => {
  const ADDR = "0x9C3a1111111111111111111111111111111111aB";
  let connected = false;
  let chainId = "0x1863d"; // 99901 Elysium
  const subs = {};
  const emit = (e, a) => (subs[e] || []).forEach((cb) => cb(a));
  const provider = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return chainId;
      if (method === "net_version") return String(parseInt(chainId, 16));
      if (method === "eth_accounts") return connected ? [ADDR] : [];
      if (method === "eth_requestAccounts") { connected = true; emit("accountsChanged", [ADDR]); return [ADDR]; }
      if (method === "wallet_switchEthereumChain") { chainId = params[0].chainId; emit("chainChanged", chainId); return null; }
      if (method === "wallet_addEthereumChain") return null;
      if (method === "eth_getBalance") return "0x8ac7230489e80000";
      if (method === "personal_sign" || method === "eth_signTypedData_v4" || method === "eth_sign") return "0x" + "11".repeat(65);
      if (method === "eth_sendTransaction") return "0x" + "22".repeat(32); // fake tx hash so the runner proceeds past confirm
      if (method === "eth_estimateGas") return "0x5208";
      if (method === "eth_call") return "0x";
      if (method === "eth_blockNumber") return "0x1";
      return null;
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

const log = [];
async function run() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  await ctx.addInitScript(`try { window.localStorage.setItem("ballast.activeNetwork", "99901"); } catch(e){}`);
  await ctx.addInitScript(WALLET);
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") { log.push("CONSOLE.ERROR: " + m.text()); } });
  page.on("pageerror", (e) => log.push("PAGEERROR: " + e.message));

  await page.goto(`${BASE}/app/create`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);

  await fill(page, "Acme Treasury Index", "Harbor Index");
  await fill(page, "ACME", "HRBR");
  await fill(page, "What is this project, and what does its treasury hold?", "A community index.");
  await page.waitForTimeout(400);

  await clickButton(page, "Connect wallet");
  await page.waitForTimeout(1500);
  await acceptTerms(page);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/01-connected.png`, fullPage: true });

  // Is the launch button enabled?
  const reviewBtn = page.getByRole("button", { name: /Review & launch/i }).first();
  const reviewExists = await reviewBtn.count();
  const reviewEnabled = reviewExists ? await reviewBtn.isEnabled().catch(() => false) : false;
  const switchBtn = page.getByRole("button", { name: /Switch to/i }).first();
  const switchShown = (await switchBtn.count()) ? await switchBtn.isVisible().catch(() => false) : false;
  log.push(`STATE: review-button-exists=${reviewExists} enabled=${reviewEnabled} switch-shown=${switchShown}`);

  if (reviewExists && reviewEnabled) {
    await reviewBtn.click().catch((e) => log.push("CLICK review err: " + e.message));
    await page.waitForTimeout(1200);
    const confirmModal = page.getByText("Confirm launch", { exact: true });
    const modalShown = (await confirmModal.count()) ? await confirmModal.isVisible().catch(() => false) : false;
    log.push(`STATE: confirm-modal-shown=${modalShown}`);
    await page.screenshot({ path: `${OUT}/02-confirm-modal.png`, fullPage: true });

    const confirmBtn = page.getByRole("button", { name: /Confirm & launch/i }).first();
    if ((await confirmBtn.count()) && (await confirmBtn.isVisible().catch(() => false))) {
      await confirmBtn.click().catch((e) => log.push("CLICK confirm err: " + e.message));
      await page.waitForTimeout(4000);
      await page.screenshot({ path: `${OUT}/03-after-confirm.png`, fullPage: true });
      const progress = page.getByText(/Deploy token|Seed the WHYPE|Launching|is live/i).first();
      log.push(`STATE: progress-visible=${(await progress.count()) ? await progress.isVisible().catch(() => false) : false}`);
    } else {
      log.push("STATE: Confirm & launch button NOT found/visible");
    }
  }

  console.log("\n==== REPRO LOG ====");
  console.log(log.join("\n"));
  await browser.close();
}
async function fill(page, placeholder, value) {
  const el = page.locator(`[placeholder="${placeholder}"]`).first();
  if (await el.count()) await el.fill(value).catch(() => {});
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
    for (let i = 0; i < n; i++) await boxes.nth(i).click({ force: true }).catch(() => {});
    await page.waitForTimeout(300);
  }
  await accept.click().catch(() => {});
}
run().catch((e) => { console.error(e); process.exit(1); });
