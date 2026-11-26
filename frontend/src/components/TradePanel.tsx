import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { readContract } from "@wagmi/core";
import { formatEther, isAddress, parseEther, type Address, type Hex } from "viem";
import { ArrowRightLeft, ShieldOff } from "lucide-react";
import { deployment } from "../config";
import { wagmiConfig } from "../config/wagmi";
import { complianceTokenAbi, coreAbi } from "../contracts/abis";
import { erc20Abi } from "../contracts/extra";
import { estimate, type Estimate, type Holding, type Launch, type LaunchState } from "../hooks/data";
import { decodeRuleCheck, type DecodedError } from "../utils/errors";
import { bnb, fmt } from "../utils/format";
import { RuleNotice, Spinner, WarnNotice } from "./ui";
import { TxStatus } from "./TxStatus";
import { useTx } from "./useTx";
import { sendTx } from "../utils/tx";

type Mode = "buy" | "sell" | "transfer";
const SLIPPAGE_BPS = 300n;

function parseAmount(v: string): bigint | null {
  try {
    if (!v.trim() || Number(v) <= 0) return null;
    return parseEther(v.trim());
  } catch {
    return null;
  }
}

export function TradePanel({ launch, state, holding }: { launch: Launch; state?: LaunchState; holding?: Holding }) {
  const { address } = useAccount();
  const [mode, setMode] = useState<Mode>("buy");
  const [amount, setAmount] = useState("1000000");
  const [to, setTo] = useState("");
  const [quote, setQuote] = useState<{ est?: Estimate; error?: DecodedError; loading?: boolean }>({});
  const [precheck, setPrecheck] = useState<DecodedError | null>(null);
  const tx = useTx();
  const amt = parseAmount(amount);
  const trading = state?.phase === 1;

  // Live estimate (buy / sell) or transfer pre-check, both straight from the contracts.
  // Clear the last result only when the user changes what they're doing, not on background refreshes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => tx.reset(), [mode, amount, to, address]);

  useEffect(() => {
    setPrecheck(null);
    if (!address || !amt) return setQuote({});
    let stale = false;
    const t = setTimeout(async () => {
      if (mode === "transfer") {
        if (!isAddress(to)) return;
        const data = (await readContract(wagmiConfig, {
          address: launch.token, abi: complianceTokenAbi, functionName: "transferCheck", args: [address, to as Address, amt],
        })) as Hex;
        if (!stale) setPrecheck(decodeRuleCheck(data));
        return;
      }
      setQuote({ loading: true });
      // The token's own rule check works on any OpenFour Core; the real Tools quote does not run it.
      const [rule, r] = await Promise.all([
        readContract(wagmiConfig, {
          address: launch.token, abi: complianceTokenAbi, functionName: mode === "buy" ? "complianceCheckBuy" : "complianceCheckSell", args: [address, amt],
        }) as Promise<Hex>,
        estimate(mode === "buy", launch.token, address, amt),
      ]);
      if (stale) return;
      setPrecheck(decodeRuleCheck(rule));
      setQuote(r);
    }, 250);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, amount, to, address, launch.token, state?.totalRaised, holding?.balance, holding?.frozen]);

  const blocked = precheck ?? (mode === "transfer" ? null : quote.error ?? null);

  async function submit(bypassChecks = false) {
    if (!address || !amt) return;
    const core = deployment!.contracts.core;
    if (mode === "buy") {
      // When bypassing, the frontend has no estimate to lean on: send a generous budget, refunded by Core.
      const pay = quote.est ? (quote.est.userPays * (10_000n + SLIPPAGE_BPS)) / 10_000n : parseEther("1");
      await tx.send("Buying…", { address: core, abi: coreAbi, functionName: "buy", args: [launch.token, amt, pay, 0n, "0x"], value: pay, account: address }, { bypassChecks });
    } else if (mode === "sell") {
      await tx.run("Selling…", async (progress) => {
        const allowance = (await readContract(wagmiConfig, { address: launch.token, abi: erc20Abi, functionName: "allowance", args: [address, core] })) as bigint;
        if (allowance < amt) {
          progress("Approving Core to take the tokens…");
          await sendTx({ address: launch.token, abi: erc20Abi, functionName: "approve", args: [core, amt], account: address });
        }
        progress("Selling…");
        const minOut = quote.est ? (quote.est.userReceives * (10_000n - SLIPPAGE_BPS)) / 10_000n : 0n;
        return sendTx({ address: core, abi: coreAbi, functionName: "sell", args: [launch.token, amt, minOut, 0n, "0x"], account: address }, { bypassChecks });
      });
    } else {
      if (!isAddress(to)) return;
      await tx.send("Transferring…", { address: launch.token, abi: complianceTokenAbi, functionName: "transfer", args: [to as Address, amt], account: address }, { bypassChecks });
    }
  }

  const chips = mode === "buy" ? ["100000", "1000000", "10000000"] : holding && holding.balance > 0n ? ["25", "50", "100"] : [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-cc border border-line p-1" role="tablist" aria-label="Trade mode">
        {(["buy", "sell", "transfer"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className="cc-tab capitalize" data-active={mode === m} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
      </div>

      {!address ? (
        <WarnNotice>Connect a wallet to trade. The contract checks your wallet's on-chain papers before every trade.</WarnNotice>
      ) : (
        <>
          {mode === "transfer" && (
            <label className="cc-label">
              Recipient
              <input className="cc-input font-mono !text-sm" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} />
            </label>
          )}
          <label className="cc-label">
            <span className="flex justify-between">
              <span>Amount ({launch.symbol})</span>
              {holding && <span className="num">Balance {fmt(holding.balance, 18, 2)}</span>}
            </span>
            <input
              className="cc-input num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
              data-status={blocked ? "error" : undefined}
              aria-invalid={!!blocked}
            />
          </label>
          {chips.length > 0 && (
            <div className="flex gap-2">
              {chips.map((c) => (
                <button
                  key={c}
                  className="cc-btn cc-btn-sm flex-1"
                  onClick={() => setAmount(mode === "buy" ? c : formatEther((holding!.balance * BigInt(c)) / 100n))}
                >
                  {mode === "buy" ? Number(c).toLocaleString("en-US") : `${c}%`}
                </button>
              ))}
            </div>
          )}

          {mode !== "transfer" && (
            <div className="rounded-cc border border-line bg-shade/70 p-3 text-sm">
              {quote.loading ? (
                <span className="flex items-center gap-2 text-muted"><Spinner size={14} /> Getting a price from OpenFour…</span>
              ) : quote.est ? (
                <div className="space-y-1">
                  <div className="flex justify-between"><span className="text-muted">{mode === "buy" ? "You pay" : "You receive"}</span><span className="num font-semibold text-text">{bnb(mode === "buy" ? quote.est.userPays : quote.est.userReceives, 6)} BNB</span></div>
                  {quote.est.totalFee > 0n && <div className="flex justify-between text-xs"><span className="text-muted">Creator fee</span><span className="num">{bnb(quote.est.totalFee, 6)} BNB</span></div>}
                  <div className="flex justify-between text-xs"><span className="text-muted">Slippage limit</span><span>{Number(SLIPPAGE_BPS) / 100}%</span></div>
                </div>
              ) : (
                <span className="text-muted">{amt ? "—" : "Enter an amount"}</span>
              )}
            </div>
          )}

          {blocked && <RuleNotice error={blocked} title="The contract will turn this away" />}
          {!trading && mode !== "transfer" && state && <WarnNotice>{state.phase === 3 ? "This launch sold out and settled, so curve trading is closed." : "Curve trading is closed for this launch."} Holders can still transfer between eligible wallets.</WarnNotice>}

          <button
            className="cc-btn cc-btn-primary w-full"
            disabled={tx.busy || !amt || !!blocked || (mode !== "transfer" && (!trading || !quote.est)) || (mode === "transfer" && !isAddress(to))}
            onClick={() => submit(false)}
          >
            {tx.busy ? <Spinner /> : mode === "transfer" ? <ArrowRightLeft size={16} /> : null}
            {mode === "buy" ? `Buy ${launch.symbol}` : mode === "sell" ? `Sell ${launch.symbol}` : "Transfer"}
          </button>

          {blocked && (
            <button className="cc-btn cc-btn-sm cc-btn-ghost w-full !text-muted hover:!text-text" disabled={tx.busy} onClick={() => submit(true)}>
              <ShieldOff size={14} /> Send it anyway and let the contract decide
            </button>
          )}
          <TxStatus state={tx.state} success={mode === "buy" ? "Bought" : mode === "sell" ? "Sold" : "Transferred"} />
        </>
      )}
    </div>
  );
}
