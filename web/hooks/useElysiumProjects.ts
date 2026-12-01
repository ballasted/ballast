"use client";

import { useReadContracts } from "wagmi";
import type { Address } from "viem";
import { erc20Abi, ballastTokenAbi } from "@/lib/abis";
import { ballastFactoryV5Abi } from "@/lib/abisV5";
import { ELYSIUM_CHAIN_ID, getChainConfig } from "@/lib/chains/registry";
import { liveQuery } from "@/lib/refresh";
import { useProjects, type Project } from "./useProjects";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

// Gen-5 (Elysium, 99901) launch enumerator — the registry(ies) are the Discover
// source, live, exactly like gen-4's useProjects, but against the simpler gen-5
// factory: no treasury, no backing lens, no asset registry. Each row maps to the
// shared Project shape (tagged chainId 99901) so one grid renders both chains.
//
// Price is intentionally absent: Elysium pools are quoted in WHYPE and there is no
// ETH/USD feed there, so a USD market cap would be fabricated — the card honestly
// shows "—" for mcap and relies on the Graduated/On-curve pill for state. Reads are
// tagged chainId 99901 so wagmi routes them to the Elysium transport.
export function useElysiumProjects() {
  const cfg = getChainConfig(ELYSIUM_CHAIN_ID);
  const CHAIN_ID = ELYSIUM_CHAIN_ID;
  const factory = cfg.addresses.factory;
  const whype = cfg.addresses.wrappedNative;
  const configured = Boolean(factory);

  const countRes = useReadContracts({
    allowFailure: true,
    contracts: factory
      ? [{ address: factory, abi: ballastFactoryV5Abi, functionName: "launchCount", chainId: CHAIN_ID }]
      : [],
    query: liveQuery(configured),
  });
  const count =
    countRes.data?.[0]?.status === "success" ? Number(countRes.data[0].result as bigint) : 0;

  const refs = Array.from({ length: count }, (_, i) => i);
  const rowsRes = useReadContracts({
    allowFailure: true,
    contracts: refs.map((i) => ({
      address: factory!,
      abi: ballastFactoryV5Abi,
      functionName: "launches",
      args: [BigInt(i)],
      chainId: CHAIN_ID,
    })),
    query: liveQuery(configured && refs.length > 0),
  });

  // launches(i) => [token, feeRouter, creator, quoteAsset, swapFeeBps]
  const rows = refs
    .map((i) => {
      const r = rowsRes.data?.[i];
      return r?.status === "success"
        ? (r.result as unknown as readonly [Address, Address, Address, Address, number])
        : undefined;
    })
    .filter((r): r is readonly [Address, Address, Address, Address, number] => Boolean(r));

  const dataRes = useReadContracts({
    allowFailure: true,
    contracts: rows.flatMap((row) => [
      { address: row[0], abi: erc20Abi, functionName: "name", chainId: CHAIN_ID } as const,
      { address: row[0], abi: erc20Abi, functionName: "symbol", chainId: CHAIN_ID } as const,
      { address: row[0], abi: ballastTokenAbi, functionName: "metadataURI", chainId: CHAIN_ID } as const,
      {
        address: factory!,
        abi: ballastFactoryV5Abi,
        functionName: "graduated",
        args: [row[0]],
        chainId: CHAIN_ID,
      } as const,
    ]),
    query: liveQuery(configured && rows.length > 0),
  });

  const projects: Project[] = [];
  let cursor = 0;
  for (const row of rows) {
    const [token, , creator, quoteAsset] = row;
    const nm = dataRes.data?.[cursor];
    const sy = dataRes.data?.[cursor + 1];
    const uri = dataRes.data?.[cursor + 2];
    const grad = dataRes.data?.[cursor + 3];
    cursor += 4;
    const hasPool = grad?.status === "success" ? Boolean(grad.result) : false;
    projects.push({
      chainId: CHAIN_ID,
      token,
      treasury: ZERO,
      creator,
      factory: factory!,
      isGen4: false,
      hasTreasury: false,
      name: nm?.status === "success" ? (nm.result as string) : undefined,
      symbol: sy?.status === "success" ? (sy.result as string) : undefined,
      metadataURI: uri?.status === "success" ? (uri.result as string) : undefined,
      backing: undefined,
      ballasted: false,
      hasPool,
      quoteAssets: whype ? [whype] : [quoteAsset],
      marketPriceWeth: undefined,
      marketPriceUsd: undefined,
      depthToDoubleUsd: undefined,
    });
  }

  return {
    projects,
    isLoading:
      countRes.isLoading || (count > 0 && rowsRes.isLoading) || (rows.length > 0 && dataRes.isLoading),
    isConfigured: configured,
    hasLaunches: rows.length > 0,
    count: rows.length,
  };
}

/** Both chains merged into one Project[] for the unified Discover board. Each row
 *  carries its own chainId so the card links chain-scoped and shows a chain badge. */
export function useAllProjects() {
  const rh = useProjects();
  const ely = useElysiumProjects();
  const projects = [...rh.projects, ...ely.projects];
  return {
    projects,
    byChain: { [rh.projects[0]?.chainId ?? 4663]: rh.projects, 99901: ely.projects },
    isLoading: rh.isLoading || ely.isLoading,
    isConfigured: rh.isConfigured || ely.isConfigured,
    hasLaunches: rh.hasLaunches || ely.hasLaunches,
    count: projects.length,
  };
}
