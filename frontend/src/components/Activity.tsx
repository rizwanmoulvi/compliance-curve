import { useState, type ReactNode } from "react";
import type { ActivityItem } from "../hooks/data";
import { countryName } from "../utils/countries";
import { bnb, fmt, timeAgo } from "../utils/format";
import { AddressLink, Empty, Pill, TxLink } from "./ui";

function describe(e: ActivityItem): { label: string; tone: "ok" | "bad" | "warn" | "neutral"; detail: ReactNode } {
  const a = e.args;
  switch (e.kind) {
    case "AddressFrozen":
      return { label: a.isFrozen ? "Wallet frozen" : "Wallet unfrozen", tone: a.isFrozen ? "bad" : "ok", detail: <AddressLink address={a.userAddress} /> };
    case "TokensFrozen":
      return { label: "Tokens frozen", tone: "warn", detail: <>{fmt(a.amount)} tokens, <AddressLink address={a.userAddress} /></> };
    case "TokensUnfrozen":
      return { label: "Tokens unfrozen", tone: "ok", detail: <>{fmt(a.amount)} tokens, <AddressLink address={a.userAddress} /></> };
    case "Paused":
      return { label: "Token paused", tone: "bad", detail: <>by <AddressLink address={a.agent} /></> };
    case "Unpaused":
      return { label: "Token unpaused", tone: "ok", detail: <>by <AddressLink address={a.agent} /></> };
    case "ForcedTransfer":
      return { label: "Forced transfer", tone: "warn", detail: <>{fmt(a.amount)} tokens, <AddressLink address={a.from} /> → <AddressLink address={a.to} /></> };
    case "RecoverySuccess":
      return { label: "Wallet recovered", tone: "warn", detail: <><AddressLink address={a.lostWallet} /> → <AddressLink address={a.newWallet} /></> };
    case "CountryRestrictionUpdated":
      return { label: a.restricted ? "Country restricted" : "Country allowed", tone: "neutral", detail: countryName(a.country) };
    case "MaxBalanceUpdated":
      return { label: "Max balance set", tone: "neutral", detail: a.maxBalance === 0n ? "No limit" : fmt(a.maxBalance) };
    case "MaxHoldersUpdated":
      return { label: "Max holders set", tone: "neutral", detail: a.maxHolders === 0n ? "No limit" : a.maxHolders.toString() };
    case "TransferPolicyUpdated":
      return { label: "Transfer policy", tone: "neutral", detail: Number(a.policy) === 1 ? "Locked" : "Permissioned" };
    case "AgentAdded":
      return { label: "Agent added", tone: "neutral", detail: <AddressLink address={a.agent} /> };
    case "AgentRemoved":
      return { label: "Agent removed", tone: "neutral", detail: <AddressLink address={a.agent} /> };
    case "Transfer":
      return { label: "Transfer", tone: "neutral", detail: <>{fmt(a.value)} tokens, <AddressLink address={a.from} /> → <AddressLink address={a.to} /></> };
    default:
      return { label: e.kind, tone: "neutral", detail: null };
  }
}

export function Activity({ trades, events }: { trades: ActivityItem[]; events: ActivityItem[] }) {
  const [tab, setTab] = useState<"trades" | "compliance">("trades");
  return (
    <div>
      <div className="mb-3 flex gap-1" role="tablist">
        <button role="tab" aria-selected={tab === "trades"} className="cc-tab" data-active={tab === "trades"} onClick={() => setTab("trades")}>
          Trades ({trades.length})
        </button>
        <button role="tab" aria-selected={tab === "compliance"} className="cc-tab" data-active={tab === "compliance"} onClick={() => setTab("compliance")}>
          Transfers & compliance ({events.length})
        </button>
      </div>
      {tab === "trades" ? (
        trades.length === 0 ? (
          <Empty compact>No trades yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="pb-2 font-medium">Side</th>
                  <th className="pb-2 font-medium">Trader</th>
                  <th className="pb-2 text-right font-medium">Tokens</th>
                  <th className="pb-2 text-right font-medium">BNB</th>
                  <th className="pb-2 text-right font-medium">When</th>
                </tr>
              </thead>
              <tbody>
                {trades.slice(0, 30).map((t) => (
                  <tr key={`${t.txHash}-${t.args.trader}`} className="border-t border-line">
                    <td className="py-2">
                      <Pill tone={t.args.isBuy ? "ok" : "bad"}>{t.args.isBuy ? "Buy" : "Sell"}</Pill>
                    </td>
                    <td className="py-2"><AddressLink address={t.args.trader} /></td>
                    <td className="num py-2 text-right text-text">{fmt(t.args.tokenAmount, 18, 0)}</td>
                    <td className="num py-2 text-right text-text">{bnb(t.args.traderQuoteAmount, 5)}</td>
                    <td className="py-2 text-right text-xs text-muted">{t.time ? timeAgo(t.time) : <TxLink hash={t.txHash} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : events.length === 0 ? (
        <Empty compact>No wallet transfers or compliance actions yet.</Empty>
      ) : (
        <ul className="space-y-2">
          {events.slice(0, 40).map((e, i) => {
            const d = describe(e);
            return (
              <li key={`${e.txHash}-${i}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-sm first:border-0 first:pt-0">
                <span className="flex flex-wrap items-center gap-2">
                  <Pill tone={d.tone}>{d.label}</Pill>
                  <span className="text-muted">{d.detail}</span>
                </span>
                <span className="text-xs text-muted">{e.time ? timeAgo(e.time) : ""} <TxLink hash={e.txHash} /></span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
