import { useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "wagmi";
import { BadgeCheck, CircleDashed, Clock, FileSignature, XCircle } from "lucide-react";
import { deployment, isLocal } from "../config";
import { deskAbi } from "../contracts/abis";
import { REQUEST_STATUS, useIdentity } from "../hooks/data";
import { AddressLink, Panel, Pill, Row, Spinner, VerifiedPill, WarnNotice, PapersStamp } from "../components/ui";
import { TxStatus } from "../components/TxStatus";
import { useTx } from "../components/useTx";
import { COUNTRY_OPTIONS, countryName } from "../utils/countries";
import { ZERO, timeAgo } from "../utils/format";

const STEPS = [
  { title: "Request", body: "You ask the demo issuer to verify this wallet and propose a country." },
  { title: "Issuer signs", body: "An operator signs three ONCHAINID claims from a key on the trusted ClaimIssuer." },
  { title: "Identity registered", body: "Claims are attached to your identity and the wallet is registered with the approved country." },
  { title: "Eligible", body: "The identity registry's isVerified() turns true and every Compliance Curve token accepts you." },
];

export default function Verification() {
  const { address } = useAccount();
  const id = useIdentity(address);
  const [country, setCountry] = useState(250);
  const tx = useTx();
  const status = id.data?.request.status ?? 0;
  const stage = id.data?.verified ? 4 : status === 1 ? 1 : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="cc-title">Get your papers</h1>
        <p className="cc-lede !mb-0">
          Your papers live on-chain in an ERC-3643 identity registry, so every Compliance Curve launch reads the same answer.
          No documents are uploaded here. This practice town uses a mock issuer, and nothing on this page is real KYC.
        </p>
      </div>

      <ol className="grid gap-3 md:grid-cols-4">
        {STEPS.map((s, i) => {
          const done = i < stage || stage === 4;
          const current = i === stage && stage !== 4;
          return (
            <li key={s.title} className={`cc-panel !p-4 ${done ? "border-brand/40" : ""}`}>
              <div className="mb-1 flex items-center gap-2 text-sm font-bold text-text">
                {done ? <BadgeCheck size={16} className="text-brand" /> : current ? <Clock size={16} className="text-warn" /> : <CircleDashed size={16} />}
                {i + 1}. {s.title}
              </div>
              <p className="text-xs leading-relaxed">{s.body}</p>
            </li>
          );
        })}
      </ol>

      {!address ? (
        <WarnNotice>Connect a wallet to check its verification status.</WarnNotice>
      ) : id.isLoading || !id.data ? (
        <div className="flex gap-2 text-sm"><Spinner /> Reading identity registry…</div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <Panel title="Status" brand action={<VerifiedPill verified={id.data.verified} />}>
            <Row label="Wallet"><AddressLink address={address} /></Row>
            <Row label="Registered in identity registry">{id.data.registered ? "Yes" : "No"}</Row>
            <Row label="ONCHAINID">{id.data.identity !== ZERO ? <AddressLink address={id.data.identity} /> : "Not deployed yet"}</Row>
            <Row label="Country (set by issuer)">{id.data.registered ? countryName(id.data.country) : "—"}</Row>
            <Row label="Request">
              <Pill tone={status === 2 ? "ok" : status === 1 ? "warn" : status >= 3 ? "bad" : "neutral"}>{REQUEST_STATUS[status]}</Pill>
              {id.data.request.requestedAt > 0n && <span className="ml-2 text-xs text-muted">{timeAgo(Number(id.data.request.requestedAt))}</span>}
            </Row>
            {(() => {
              const stamp = id.data.verified ? { label: "Approved", tone: "ok" as const }
                : status === 1 ? { label: "Pending", tone: "warn" as const }
                : status === 3 ? { label: "Rejected", tone: "bad" as const }
                : status === 4 ? { label: "Revoked", tone: "bad" as const }
                : null;
              return stamp && <div className="-mb-2 mt-2 flex justify-end"><PapersStamp {...stamp} /></div>;
            })()}
          </Panel>

          <Panel title="Required claims">
            <ul className="space-y-2">
              {id.data.claims.map((c) => (
                <li key={c.label} className="flex items-center justify-between rounded-cc border border-line px-3 py-2 text-sm">
                  <span className="flex items-center gap-2 font-mono text-[13px] text-text">
                    <FileSignature size={14} className="text-muted" /> {c.label}
                  </span>
                  {c.valid ? <Pill tone="ok">Valid</Pill> : c.present ? <Pill tone="bad" icon={<XCircle size={12} />}>Revoked</Pill> : <Pill>Missing</Pill>}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs">
              Trusted issuer <AddressLink address={deployment?.contracts.claimIssuer} /> and registry <AddressLink address={deployment?.contracts.identityRegistry} />
            </p>
          </Panel>

          {!id.data.verified && (
            <Panel title={status === 1 ? "Request pending" : "Request verification"} className="md:col-span-2">
              {status === 1 ? (
                <div className="space-y-2 text-sm">
                  <p>
                    Requested for {countryName(id.data.request.requestedCountry)}. The demo issuer still has to approve it in the{" "}
                    <Link to="/admin">compliance dashboard</Link>.
                  </p>
                  {isLocal && <p className="text-xs">Local demo: open the wallet menu, switch to “Compliance admin”, and approve the request.</p>}
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="cc-label min-w-60 flex-1">
                    Country of residence (proposed)
                    <select className="cc-select" value={country} onChange={(e) => setCountry(Number(e.target.value))}>
                      {COUNTRY_OPTIONS.map((c) => (
                        <option key={c.code} value={c.code}>{c.name} ({c.code})</option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="cc-btn cc-btn-primary"
                    disabled={tx.busy}
                    onClick={() =>
                      tx.send("Submitting request…", {
                        address: deployment!.contracts.verificationDesk, abi: deskAbi, functionName: "requestVerification", args: [country], account: address,
                      })
                    }
                  >
                    {tx.busy && <Spinner />} Request verification
                  </button>
                  <p className="w-full text-xs">The issuer decides the country that goes on-chain. You can't set it yourself.</p>
                </div>
              )}
              <div className="mt-3"><TxStatus state={tx.state} success="Request submitted" /></div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
