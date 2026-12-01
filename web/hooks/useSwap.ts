"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { parseUnits, maxUint160, encodeFunctionData, type Address } from "viem";
import { erc20Abi, permit2Abi, quoterAbi, stateViewAbi } from "@/lib/abis";
import { ballastHookV5Abi } from "@/lib/abisV5";
import { DEFAULT_CHAIN_ID } from "@/lib/chains/registry";
import { swapConfigForChain } from "@/lib/chains/swapConfig";
import { poolId as computePoolId } from "@/lib/pool";
import { quoteElysiumExactIn } from "@/lib/elysiumQuote";
import { poolKeyForToken, candidatePoolKeys, buyZeroForOne, sellZeroForOne } from "@/lib/pool";
import { buildV4SwapInput, buildErc20SwapInput, swapDeadline, computeMinOut, type SwapSide } from "@/lib/swap";
import { universalRouterExecuteAbi } from "@/lib/robinhoodRouter";
import { decodeTxError } from "@/lib/txError";
import { pollReceipt, replayForRevert } from "@/lib/waitForReceipt";
import { useInvalidateChainReads } from "@/hooks/useInvalidateChainReads";

const MAX_EXPIRATION = 2n ** 48n - 1n;
// Re-approve Permit2 if the existing allowance expires within this window — a
// still-valid-but-about-to-expire allowance would otherwise revert mid-swap.
const EXPIRATION_BUFFER_SEC = 300;

export type SwapPhase = "idle" | "quoting" | "approving" | "swapping" | "success" | "error";

/**
 * Quote + execute an exact-in swap through the forked UniversalRouter, with the
 * native wrap/unwrap done INSIDE the router's single execute() call (WRAP_ETH /
 * UNWRAP_WETH commands) — never a separate wrap transaction.
 *
 * CHAIN-SCOPED (one app, two chains): the trailing `chainId` selects which chain's
 * router/hook/wrapped-native/quote path to use (via swapConfigForChain). It defaults
 * to the default chain (4663), so every existing gen-4 call site is byte-identical;
 * the gen-5 (Elysium) panel passes 99901 and WHYPE.
 *
 * The approval flow is ASYMMETRIC:
 *   • BUY (native → token): the router wraps msg.value to the wrapped-native it holds
 *     and settles from its own balance, so nothing is pulled from the wallet — NO
 *     approvals, a single signature (execute).
 *   • SELL (token → native): the token is in the wallet, so it's pulled via Permit2.
 */
export function useSwap(
  token: Address | undefined,
  side: SwapSide,
  amountStr: string,
  slippageBps = 100,
  quoteAsset: Address | undefined = undefined,
  chainId: number = DEFAULT_CHAIN_ID,
) {
  const cfg = useMemo(() => swapConfigForChain(chainId), [chainId]);
  const CHAIN_ID = cfg.chainId;
  // Default the quote asset to the chain's wrapped-native when the caller doesn't
  // pass one (the common native-paired case).
  const qa = quoteAsset ?? cfg.wrappedNative;

  const { address: account } = useAccount();
  const publicClient = usePublicClient({ chainId: CHAIN_ID });
  const { writeContractAsync } = useWriteContract();
  const invalidateChainReads = useInvalidateChainReads();

  const [phase, setPhase] = useState<SwapPhase>("idle");
  const [quote, setQuote] = useState<bigint | undefined>();
  const [quoteError, setQuoteError] = useState<string | undefined>();
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>();
  const [error, setError] = useState<string | undefined>();

  // A native leg only exists when the trade is against the wrapped-native quote asset
  // (the router's WRAP_ETH/UNWRAP_WETH commands only make sense there); any other
  // quote asset (SGOV/NVDA/SPY) is a plain ERC-20 on both sides, pulled/paid via
  // Permit2 in both directions — see buildErc20SwapInput.
  const isNativeEthBuy = side === "buy" && Boolean(qa) && qa === cfg.wrappedNative;
  const inputCurrency = side === "buy" ? qa : token;

  // Decimals read LIVE from whatever `inputCurrency` actually is, never hardcoded.
  const [inputDecimals, setInputDecimals] = useState<number | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    setInputDecimals(undefined);
    if (!publicClient || !inputCurrency) return;
    publicClient
      .readContract({ address: inputCurrency, abi: erc20Abi, functionName: "decimals" })
      .then((d) => {
        if (!cancelled) setInputDecimals(Number(d));
      })
      .catch(() => {
        if (!cancelled) setInputDecimals(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [publicClient, inputCurrency]);

  let amountIn = 0n;
  try {
    amountIn = amountStr && inputDecimals !== undefined ? parseUnits(amountStr, inputDecimals) : 0n;
  } catch {
    amountIn = 0n;
  }

  // Which hook does THIS token's pool live under? The hook is fixed in the pool's
  // immutable PoolKey at graduation, so after a hook redeploy a prior token's pool
  // still sits under the OLD hook. The candidate hook list is this chain's hook union
  // (gen-4 multi-hook; gen-5 the single Elysium hook).
  const candidates = useMemo(
    () => (token && qa ? candidatePoolKeys(token, qa, cfg.hooks) : []),
    [token, qa, cfg.hooks],
  );
  const [resolvedHook, setResolvedHook] = useState<Address | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    setResolvedHook(undefined);
    const sv = cfg.stateView;
    const first = candidates[0];
    if (!token || !publicClient || !sv || !first || candidates.length <= 1) return;
    (async () => {
      try {
        const liqs = await Promise.all(
          candidates.map((c) =>
            publicClient
              .readContract({ address: sv, abi: stateViewAbi, functionName: "getLiquidity", args: [c.id] })
              .catch(() => 0n),
          ),
        );
        if (cancelled) return;
        const live = candidates.find((_, i) => (liqs[i] as bigint) > 0n);
        setResolvedHook((live ?? first).hook);
      } catch {
        if (!cancelled) setResolvedHook(first.hook);
      }
    })();
    return () => { cancelled = true; };
  }, [token, publicClient, candidates, cfg.stateView]);

  // The hook to key the pool with: the sole hook when there are no priors (immediate,
  // zero extra reads), else the resolved live one (undefined until the probe lands).
  const hookForKey = candidates.length <= 1 ? candidates[0]?.hook : resolvedHook;

  // Elysium (gen-5) has no V4Quoter deployed: quote from live pool state read via
  // PoolManager.extsload + single-tick v4 math (lib/elysiumQuote.ts), using the
  // pool's creator fee.
  const useElysiumQuote = cfg.useElysiumQuote;
  const poolManager = cfg.poolManager;
  useEffect(() => {
    if (!useElysiumQuote) return;
    let cancelled = false;
    if (
      !token ||
      !publicClient ||
      !qa ||
      amountIn === 0n ||
      !hookForKey ||
      !poolManager
    ) {
      setQuote(undefined);
      setQuoteError(undefined);
      return;
    }
    const key = poolKeyForToken(token, qa, hookForKey);
    if (!key) return;
    const tokenAddr = token;
    const qaAddr = qa;
    const hookAddr = hookForKey;
    setPhase("quoting");
    (async () => {
      try {
        const feeBps = (await publicClient.readContract({
          address: hookAddr,
          abi: ballastHookV5Abi,
          functionName: "poolFeeBps",
          args: [computePoolId(key)],
        })) as number;
        const out = await quoteElysiumExactIn({
          client: publicClient,
          poolManager,
          token: tokenAddr,
          quoteAsset: qaAddr,
          hook: hookAddr,
          feeBps: Number(feeBps),
          side,
          amountIn,
        });
        if (cancelled) return;
        if (out > 0n) {
          setQuote(out);
          setQuoteError(undefined);
        } else {
          setQuote(undefined);
          setQuoteError("No pool liquidity");
        }
        setPhase("idle");
      } catch (e) {
        if (cancelled) return;
        setQuote(undefined);
        setQuoteError(e instanceof Error ? e.message.split("\n")[0] : "No quote");
        setPhase("idle");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [useElysiumQuote, token, publicClient, amountIn, side, hookForKey, qa, poolManager]);

  // Quote via V4Quoter (revert-based; simulate to read the return value).
  useEffect(() => {
    if (useElysiumQuote) return;
    let cancelled = false;
    if (!token || !publicClient || !cfg.quoter || !qa || amountIn === 0n || !hookForKey) {
      setQuote(undefined);
      setQuoteError(undefined);
      return;
    }
    const key = poolKeyForToken(token, qa, hookForKey);
    if (!key) return;
    setPhase("quoting");
    publicClient
      .simulateContract({
        address: cfg.quoter,
        abi: quoterAbi,
        functionName: "quoteExactInputSingle",
        args: [
          {
            poolKey: key,
            zeroForOne: side === "buy" ? buyZeroForOne(token, qa) : sellZeroForOne(token, qa),
            exactAmount: amountIn,
            hookData: "0x",
          },
        ],
      })
      .then((res) => {
        if (cancelled) return;
        setQuote((res.result as readonly [bigint, bigint])[0]);
        setQuoteError(undefined);
        setPhase("idle");
      })
      .catch((e) => {
        if (cancelled) return;
        setQuote(undefined);
        setQuoteError(e instanceof Error ? e.message.split("\n")[0] : "No quote");
        setPhase("idle");
      });
    return () => {
      cancelled = true;
    };
  }, [useElysiumQuote, token, publicClient, amountIn, side, hookForKey, qa, cfg.quoter]);

  const minOut = computeMinOut(quote, slippageBps);

  const swap = useCallback(async () => {
    if (!token || !account || !publicClient || !inputCurrency) return;
    if (!cfg.universalRouter || amountIn === 0n || minOut === 0n) return;
    const inCur = inputCurrency; // narrowed for closures
    const router = cfg.universalRouter;
    const permit2 = cfg.permit2;
    setError(undefined);
    setTxHash(undefined);

    const send = async (write: () => Promise<`0x${string}`>) => {
      const hash = await write();
      setTxHash(hash);
      const outcome = await pollReceipt(publicClient, hash);
      if (outcome.status === "lost") {
        throw new Error(`We lost track of the transaction — check the explorer before retrying: ${hash}`);
      }
      if (outcome.status === "reverted") {
        const replayErr = await replayForRevert(publicClient, hash);
        if (replayErr !== undefined) throw replayErr;
        throw new Error(`Transaction reverted — check the explorer: ${hash}`);
      }
      return hash;
    };

    try {
      if (isNativeEthBuy) {
        const nativeBalance = await publicClient.getBalance({ address: account });
        if (nativeBalance < amountIn) {
          throw new Error("Not enough balance for this buy — reduce the amount or add funds (gas is on top of this).");
        }
      } else {
        // 1. token -> Permit2 allowance (one-time max).
        const erc20Allowance = (await publicClient.readContract({
          address: inCur,
          abi: erc20Abi,
          functionName: "allowance",
          args: [account, permit2],
        })) as bigint;
        if (erc20Allowance < amountIn) {
          setPhase("approving");
          await send(() =>
            writeContractAsync({
              address: inCur,
              abi: erc20Abi,
              functionName: "approve",
              args: [permit2, maxUint160],
              chainId: CHAIN_ID,
            }),
          );
        }

        // 2. Permit2 -> router allowance (re-approve if short or expiring).
        const [permitAmount, permitExpiration] = (await publicClient.readContract({
          address: permit2,
          abi: permit2Abi,
          functionName: "allowance",
          args: [account, inCur, router],
        })) as readonly [bigint, number, number];
        const nowSec = Math.floor(Date.now() / 1000);
        const permitExpired = Number(permitExpiration) <= nowSec + EXPIRATION_BUFFER_SEC;
        if (permitAmount < amountIn || permitExpired) {
          setPhase("approving");
          await send(() =>
            writeContractAsync({
              address: permit2,
              abi: permit2Abi,
              functionName: "approve",
              args: [inCur, router, maxUint160, Number(MAX_EXPIRATION)],
              chainId: CHAIN_ID,
            }),
          );
        }
      }

      // 3. Swap. Against the wrapped-native, the wrap (buy) / unwrap (sell) happen
      //    INSIDE this one call; `value` is the native to wrap on a buy, 0 on a sell.
      //    Against any other quote asset both directions are a plain Permit2-in /
      //    TAKE_ALL-out swap with value 0.
      if (!token || !qa) throw new Error("Could not build swap");
      const built =
        qa === cfg.wrappedNative
          ? buildV4SwapInput({ token, side, amountIn, amountOutMinimum: minOut, hook: hookForKey, wrappedNative: cfg.wrappedNative })
          : buildErc20SwapInput({ token, quoteAsset: qa, side, amountIn, amountOutMinimum: minOut, hook: hookForKey });
      if (!built) throw new Error("Could not build swap");
      setPhase("swapping");
      const hash = await send(() =>
        writeContractAsync({
          address: router,
          abi: universalRouterExecuteAbi,
          functionName: "execute",
          args: [built.commands, built.inputs, swapDeadline(Math.floor(Date.now() / 1000))],
          value: built.value,
          chainId: CHAIN_ID,
        }),
      );
      setTxHash(hash);
      setPhase("success");
      invalidateChainReads();
    } catch (e: unknown) {
      setError(decodeTxError(e));
      setPhase("error");
    }
  }, [
    token,
    account,
    publicClient,
    inputCurrency,
    amountIn,
    minOut,
    side,
    writeContractAsync,
    hookForKey,
    invalidateChainReads,
    qa,
    isNativeEthBuy,
    cfg,
    CHAIN_ID,
  ]);

  // The main native BUY as a single {to,data,value} call, for composing into an
  // EIP-5792 round-up batch (useRoundup). Returns undefined for a sell or any
  // ERC-20-input leg.
  const buildBuyCall = useCallback(():
    | { to: Address; data: `0x${string}`; value: bigint }
    | undefined => {
    if (!isNativeEthBuy || !token || amountIn === 0n || minOut === 0n || !cfg.universalRouter) return undefined;
    const built = buildV4SwapInput({ token, side: "buy", amountIn, amountOutMinimum: minOut, hook: hookForKey, wrappedNative: cfg.wrappedNative });
    if (!built) return undefined;
    return {
      to: cfg.universalRouter,
      data: encodeFunctionData({
        abi: universalRouterExecuteAbi,
        functionName: "execute",
        args: [built.commands, built.inputs, swapDeadline(Math.floor(Date.now() / 1000))],
      }),
      value: built.value,
    };
  }, [isNativeEthBuy, token, amountIn, minOut, hookForKey, cfg]);

  return {
    phase,
    quote,
    minOut,
    quoteError,
    txHash,
    error,
    amountIn,
    isNativeEthBuy,
    buildBuyCall,
    canSwap: cfg.isSwapConfigured && Boolean(account) && amountIn > 0n && quote !== undefined,
    swap,
    reset: () => {
      setPhase("idle");
      setError(undefined);
      setTxHash(undefined);
    },
  };
}
