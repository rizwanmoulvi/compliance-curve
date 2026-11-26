import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "wagmi";
import { readContract, signMessage } from "@wagmi/core";
import { isAddress, parseEther, type Address, type Hex } from "viem";
import { Ban, Check, Lock, Pause, Play, ShieldAlert, Snowflake, Sun, X } from "lucide-react";
import { deployment } from "../config";
import { wagmiConfig } from "../config/wagmi";
import { complianceTokenAbi, deskAbi } from "../contracts/abis";
import {
  REQUEST_STATUS, useActivity, useAllLaunchStates, useApplicants, useDeskRole, useHolding, useLaunches, type Applicant, type Launch,
} from "../hooks/data";
import { Activity } from "../components/Activity";
import { AddressLink, Empty, Panel, Pill, Row, Spinner, WarnNotice } from "../components/ui";
import { TxStatus } from "../components/TxStatus";
import { useTx } from "../components/useTx";
import { sendTx } from "../utils/tx";
import { COUNTRY_OPTIONS, countryName } from "../utils/countries";
import { fmt, timeAgo } from "../utils/format";

/* ---------------- Verification desk (operators) ---------------- */

function ApplicantRow({ a, account }: { a: Applicant; account: Address }) {
  const [country, setCountry] = useState(a.requestedCountry || 250);
  const tx = useTx();
  const desk = deployment!.contracts.verificationDesk;

  const approve = () =>
    tx.run("Signing claims…", async (progress) => {
      // The operator's key on the ClaimIssuer signs one claim per required topic.
      const sigs: Hex[] = [];
      for (const [i, t] of deployment!.claimTopics.entries()) {
        progress(`Signing claim ${i + 1} of ${deployment!.claimTopics.length}…`);
        const digest = (await readContract(wagmiConfig, { address: desk, abi: deskAbi, functionName: "claimDigest", args: [a.wallet, BigInt(t), country] })) as Hex;
        sigs.push(await signMessage(wagmiConfig, { account, message: { raw: digest } }));
      }
      progress("Registering identity…");
      return sendTx({ address: desk, abi: deskAbi, functionName: "approve", args: [a.wallet, country, sigs], account });
    });

  return (
    <li className="border-t border-line py-3 first:border-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <AddressLink address={a.wallet} />
          <Pill tone={a.status === 2 ? "ok" : a.status === 1 ? "warn" : a.status >= 3 ? "bad" : "neutral"}>{REQUEST_STATUS[a.status]}</Pill>
          <span className="text-xs text-muted">
            {a.status === 2 ? `Registered: ${countryName(a.country)}` : `Requested: ${countryName(a.requestedCountry)}`}
            {a.requestedAt > 0 && `, ${timeAgo(a.requestedAt)}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {a.status !== 2 && (
            <>
              <select className="cc-select !h-9 !w-44 !text-sm" value={country} onChange={(e) => setCountry(Number(e.target.value))} aria-label="Approved country">
                {COUNTRY_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
              </select>
              <button className="cc-btn cc-btn-sm cc-btn-primary" disabled={tx.busy} onClick={approve}><Check size={14} /> Approve</button>
            </>
          )}
          {a.status === 1 && (
            <button className="cc-btn cc-btn-sm" disabled={tx.busy} onClick={() => tx.send("Rejecting…", { address: desk, abi: deskAbi, functionName: "reject", args: [a.wallet], account })}>
              <X size={14} /> Reject
            </button>
          )}
          {a.status === 2 && (
            <button className="cc-btn cc-btn-sm cc-btn-danger" disabled={tx.busy} onClick={() => tx.send("Revoking claims…", { address: desk, abi: deskAbi, functionName: "revoke", args: [a.wallet], account })}>
              <Ban size={14} /> Revoke
            </button>
          )}
        </div>
      </div>
      <div className="mt-2"><TxStatus state={tx.state} success="Done" /></div>
    </li>
  );
}

function DeskPanel({ account }: { account: Address }) {
  const applicants = useApplicants();
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const list = (applicants.data ?? []).filter((a) => filter === "all" || a.status === 1);
  const pending = applicants.data?.filter((a) => a.status === 1).length ?? 0;
  return (
    <Panel
      title={<>Verification requests {pending > 0 && <Pill tone="warn">{pending} pending</Pill>}</>}
      action={
        <div className="flex rounded-cc border border-line p-0.5">
          {(["pending", "all"] as const).map((f) => (
            <button key={f} className="cc-tab !py-1 capitalize" data-active={filter === f} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
      }
    >
      <p className="mb-3 text-xs">Approving signs KYC_VERIFIED, COUNTRY_ELIGIBLE and INVESTOR_ELIGIBLE with your issuer key, then registers the identity. Mock issuer: no documents are checked.</p>
      {applicants.isLoading ? <Spinner /> : list.length === 0 ? <Empty>No {filter === "pending" ? "pending " : ""}requests.</Empty> : (
        <ul>{list.map((a) => <ApplicantRow key={a.wallet} a={a} account={account} />)}</ul>
      )}
    </Panel>
  );
}

/* ---------------- Token controls (agents / owner) ---------------- */

function WalletTools({ launch, account }: { launch: Launch; account: Address }) {
  const [wallet, setWallet] = useState("");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const tx = useTx();
  const target = isAddress(wallet) ? (wallet as Address) : undefined;
  const h = useHolding(launch, target);
  const call = (label: string, functionName: string, args: readonly unknown[]) =>
    tx.send(label, { address: launch.token, abi: complianceTokenAbi, functionName, args, account });
  const amt = (() => { try { return amount ? parseEther(amount) : 0n; } catch { return 0n; } })();

  return (
    <div className="space-y-3">
      <label className="cc-label">
        Wallet
        <input className="cc-input font-mono !text-sm" placeholder="0x…" value={wallet} onChange={(e) => setWallet(e.target.value.trim())} spellCheck={false} />
      </label>
      {target && h.data && (
        <div className="rounded-cc border border-line p-3">
          <Row label="Balance">{fmt(h.data.balance, 18, 2)} {launch.symbol}</Row>
          <Row label="Status">{h.data.frozen ? <Pill tone="bad" icon={<Snowflake size={12} />}>Frozen</Pill> : <Pill tone="ok">Active</Pill>}</Row>
          <Row label="Frozen tokens">{fmt(h.data.frozenTokens, 18, 2)}</Row>
          <div className="mt-3 flex flex-wrap gap-2">
            {h.data.frozen ? (
              <button className="cc-btn cc-btn-sm" disabled={tx.busy} onClick={() => call("Unfreezing wallet…", "setAddressFrozen", [target, false])}><Sun size={14} /> Unfreeze wallet</button>
            ) : (
              <button className="cc-btn cc-btn-sm cc-btn-danger" disabled={tx.busy} onClick={() => call("Freezing wallet…", "setAddressFrozen", [target, true])}><Snowflake size={14} /> Freeze wallet</button>
            )}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
            <input className="cc-input num !h-9 !text-sm" placeholder={`Amount of ${launch.symbol}`} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Token amount" />
            <button className="cc-btn cc-btn-sm" disabled={tx.busy || amt === 0n} onClick={() => call("Freezing tokens…", "freezePartialTokens", [target, amt])}>Freeze amount</button>
            <button className="cc-btn cc-btn-sm" disabled={tx.busy || amt === 0n} onClick={() => call("Unfreezing tokens…", "unfreezePartialTokens", [target, amt])}>Unfreeze amount</button>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
            <input className="cc-input font-mono !h-9 !text-sm" placeholder="Forced transfer to 0x… (must be eligible)" value={to} onChange={(e) => setTo(e.target.value.trim())} aria-label="Forced transfer recipient" />
            <button className="cc-btn cc-btn-sm cc-btn-danger" disabled={tx.busy || amt === 0n || !isAddress(to)} onClick={() => call("Forcing transfer…", "forcedTransfer", [target, to, amt])}>Forced transfer</button>
          </div>
        </div>
      )}
      <TxStatus state={tx.state} success="Done" />
    </div>
  );
}

function RulesEditor({ launch, account }: { launch: Launch; account: Address }) {
  const states = useAllLaunchStates([launch]);
  const cs = states.data?.[launch.token]?.compliance;
  const [maxBalance, setMaxBalance] = useState("");
  const [maxHolders, setMaxHolders] = useState("");
  const [country, setCountry] = useState(364);
  const tx = useTx();
  const call = (label: string, functionName: string, args: readonly unknown[]) =>
    tx.send(label, { address: launch.token, abi: complianceTokenAbi, functionName, args, account });
  if (!cs) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input className="cc-input num !h-9 !text-sm" placeholder={`Max per wallet (now ${cs.maxBalance > 0n ? fmt(cs.maxBalance, 18, 0) : "none"})`} value={maxBalance} onChange={(e) => setMaxBalance(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Max per wallet" />
        <button className="cc-btn cc-btn-sm" disabled={tx.busy || !maxBalance} onClick={() => call("Updating wallet cap…", "setMaxBalance", [parseEther(maxBalance)])}>Set wallet cap</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input className="cc-input num !h-9 !text-sm" placeholder={`Max holders (now ${cs.maxHolders > 0n ? cs.maxHolders : "none"})`} value={maxHolders} onChange={(e) => setMaxHolders(e.target.value.replace(/\D/g, ""))} aria-label="Max holders" />
        <button className="cc-btn cc-btn-sm" disabled={tx.busy || !maxHolders} onClick={() => call("Updating holder cap…", "setMaxHolders", [BigInt(maxHolders)])}>Set holder cap</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className="cc-select !h-9 !w-52 !text-sm" value={country} onChange={(e) => setCountry(Number(e.target.value))} aria-label="Country">
          {COUNTRY_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
        {cs.restrictedCountries.includes(country) ? (
          <button className="cc-btn cc-btn-sm" disabled={tx.busy} onClick={() => call("Allowing country…", "setCountryRestriction", [[country], false])}>Allow country</button>
        ) : (
          <button className="cc-btn cc-btn-sm cc-btn-danger" disabled={tx.busy} onClick={() => call("Restricting country…", "setCountryRestriction", [[country], true])}>Restrict country</button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Transfers:</span>
        <button className="cc-btn cc-btn-sm" disabled={tx.busy || cs.transferPolicy === 0} onClick={() => call("Updating policy…", "setTransferPolicy", [0])}>Permissioned</button>
        <button className="cc-btn cc-btn-sm" disabled={tx.busy || cs.transferPolicy === 1} onClick={() => call("Updating policy…", "setTransferPolicy", [1])}><Lock size={13} /> Locked</button>
      </div>
      <TxStatus state={tx.state} success="Rules updated" />
    </div>
  );
}

function TokenAdmin({ launch, account }: { launch: Launch; account: Address }) {
  const me = useHolding(launch, account);
  const states = useAllLaunchStates([launch]);
  const activity = useActivity(launch);
  const tx = useTx();
  const cs = states.data?.[launch.token]?.compliance;
  if (me.isLoading) return <Spinner />;
  const isAgent = !!me.data?.isAgent;
  const isOwner = !!me.data?.isOwner;

  return (
    <div className="space-y-5">
      {!isAgent && !isOwner && (
        <WarnNotice>This wallet is not an agent or the owner of {launch.symbol}. You can view its compliance events; actions are hidden.</WarnNotice>
      )}
      {(isAgent || isOwner) && (
        <div className="grid gap-5 lg:grid-cols-2">
          {isAgent && (
            <Panel
              title="Agent actions"
              action={
                cs?.paused ? (
                  <button className="cc-btn cc-btn-sm cc-btn-primary" disabled={tx.busy} onClick={() => tx.send("Unpausing…", { address: launch.token, abi: complianceTokenAbi, functionName: "unpause", account })}><Play size={14} /> Unpause token</button>
                ) : (
                  <button className="cc-btn cc-btn-sm cc-btn-danger" disabled={tx.busy} onClick={() => tx.send("Pausing…", { address: launch.token, abi: complianceTokenAbi, functionName: "pause", account })}><Pause size={14} /> Pause token</button>
                )
              }
            >
              <div className="mb-3"><TxStatus state={tx.state} success={cs?.paused ? "Paused" : "Unpaused"} /></div>
              <WalletTools launch={launch} account={account} />
            </Panel>
          )}
          {isOwner && (
            <Panel title="Rules (owner)">
              <RulesEditor launch={launch} account={account} />
            </Panel>
          )}
        </div>
      )}
      <Panel title={`${launch.symbol} activity`}>
        {activity.data ? <Activity trades={activity.data.trades} events={activity.data.events} /> : <Spinner />}
      </Panel>
    </div>
  );
}

/* ---------------- Page ---------------- */

export default function ComplianceDashboard() {
  const { address } = useAccount();
  const role = useDeskRole(address);
  const launches = useLaunches();
  const [selected, setSelected] = useState<string>("");
  const launch = useMemo(
    () => launches.data?.find((l) => l.token === selected) ?? launches.data?.find((l) => l.token.toLowerCase() === deployment?.demoToken?.toLowerCase()) ?? launches.data?.[0],
    [launches.data, selected],
  );

  if (!address)
    return (
      <div className="mx-auto max-w-xl">
        <h1 className="cc-title">Sheriff's office</h1>
        <WarnNotice>Connect an operator or token-agent wallet. Other wallets only see a read-only event log.</WarnNotice>
      </div>
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="cc-title">Sheriff's office</h1>
          <p className="cc-lede !mb-0">Approve papers, freeze wallets and set the rules. The contract only accepts these calls from operators and agents, whatever this page shows.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {role.data?.isOperator && <Pill tone="ok">Desk operator</Pill>}
          {!role.data?.isOperator && <Pill icon={<ShieldAlert size={12} />}>Not a desk operator</Pill>}
        </div>
      </div>

      {role.data?.isOperator && <DeskPanel account={address} />}

      <Panel
        title="Token controls"
        action={
          launches.data && launches.data.length > 1 ? (
            <select className="cc-select !h-9 !w-60 !text-sm" value={launch?.token ?? ""} onChange={(e) => setSelected(e.target.value)} aria-label="Token">
              {launches.data.map((l) => <option key={l.token} value={l.token}>{l.name} (${l.symbol})</option>)}
            </select>
          ) : null
        }
      >
        {launch ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-semibold text-text">{launch.name}</span>
            <AddressLink address={launch.token} />
            <Link to={`/token/${launch.token}`}>Open token page</Link>
          </div>
        ) : (
          <Empty>No launches yet.</Empty>
        )}
      </Panel>
      {launch && <TokenAdmin key={launch.token} launch={launch} account={address} />}
    </div>
  );
}
