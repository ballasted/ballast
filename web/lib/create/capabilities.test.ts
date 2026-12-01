import { describe, it, expect, afterEach, vi } from "vitest";

// Regression: production showed "Launching on Robinhood Chain soon" with the
// launch button DISABLED because the capability gate read the chain-registry's
// factory address, which comes from a DYNAMIC `process.env[name]` lookup that
// Next.js cannot inline into the client bundle (so it was undefined in prod).
// Robinhood must resolve launchability from its gen-4 BUILD-TIME constant
// (FACTORY_ADDRESS, a static literal env read) — the same source the launch
// runner uses — and must NEVER depend on a new env var.
//
// The create page renders the launch button DISABLED iff `!info.launchable`, so
// asserting `createChainInfo(4663).launchable === true` (wallet connected is a
// separate, later branch) is exactly "the 4663 launch button is not disabled".

async function freshCapabilities(factoryEnv: string | undefined) {
  vi.resetModules();
  if (factoryEnv === undefined) vi.stubEnv("NEXT_PUBLIC_FACTORY_ADDRESS", "");
  else vi.stubEnv("NEXT_PUBLIC_FACTORY_ADDRESS", factoryEnv);
  const [{ createChainInfo }, { ROBINHOOD_CHAIN_ID, ELYSIUM_CHAIN_ID, BNB_CHAIN_ID, SOLANA_NETWORK }] =
    await Promise.all([import("./capabilities"), import("@/lib/chains/registry")]);
  return { createChainInfo, ROBINHOOD_CHAIN_ID, ELYSIUM_CHAIN_ID, BNB_CHAIN_ID, SOLANA_NETWORK };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("createChainInfo — Robinhood launch must never be gated to 'soon'", () => {
  it("4663 is launchable from the gen-4 build-time FACTORY_ADDRESS (button enabled)", async () => {
    const { createChainInfo, ROBINHOOD_CHAIN_ID } = await freshCapabilities(
      "0x069974136c78Cf0F2162463B95321E59F56523D8",
    );
    const info = createChainInfo(ROBINHOOD_CHAIN_ID);
    expect(info.launchable).toBe(true);
    // The disabled-button condition in CreateFlow is exactly `!info.launchable`.
    expect(!info.launchable).toBe(false);
  });

  it("Elysium stays launchable via its hardcoded deployed default (not an env var)", async () => {
    const { createChainInfo, ELYSIUM_CHAIN_ID } = await freshCapabilities(undefined);
    expect(createChainInfo(ELYSIUM_CHAIN_ID).launchable).toBe(true);
  });

  it("BNB and Solana are NOT launchable yet (contracts undeployed)", async () => {
    const { createChainInfo, BNB_CHAIN_ID, SOLANA_NETWORK } = await freshCapabilities(undefined);
    expect(createChainInfo(BNB_CHAIN_ID).launchable).toBe(false);
    expect(createChainInfo(SOLANA_NETWORK).launchable).toBe(false);
  });

  // Solana carries a PLACEHOLDER chainId equal to Robinhood's (it's non-EVM and the
  // field only exists to keep the type simple), but its networkId is "solana". The
  // preview card discriminates "render the gen-4 ETH view" on NETWORKID, never
  // chainId — a chainId check wrongly rendered ETH/stock/80-20 values for Solana.
  // This pins that distinction so the discriminator can't silently regress.
  it("Solana's networkId is 'solana' (distinct from Robinhood) even though its chainId is a Robinhood placeholder", async () => {
    const { createChainInfo, SOLANA_NETWORK, ROBINHOOD_CHAIN_ID } = await freshCapabilities(undefined);
    const sol = createChainInfo(SOLANA_NETWORK);
    expect(sol.networkId).toBe(SOLANA_NETWORK);
    expect(sol.networkId).not.toBe(ROBINHOOD_CHAIN_ID);
    expect(sol.isSolana).toBe(true);
    // Robinhood is the only network whose networkId equals ROBINHOOD_CHAIN_ID.
    expect(createChainInfo(ROBINHOOD_CHAIN_ID).networkId).toBe(ROBINHOOD_CHAIN_ID);
  });
});
