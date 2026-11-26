import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAccount } from "wagmi";
import { signMessage } from "@wagmi/core";
import { decodeEventLog, isAddress, parseEther, type Address } from "viem";
import { Lock, Rocket, X } from "lucide-react";
import { chain, deployment, presetId } from "../config";
import { wagmiConfig } from "../config/wagmi";
import { coreAbi } from "../contracts/abis";
import { useCoreSigner } from "../hooks/data";
import { Panel, Row, Spinner, WarnNotice } from "../components/ui";
import { TxStatus } from "../components/TxStatus";
import { useTx } from "../components/useTx";
import { sendTx } from "../utils/tx";
import { COUNTRY_OPTIONS, countryName } from "../utils/countries";
import { createDigest, encodeCreateArgs, metadataUri } from "../utils/create";
import { fmt, sameAddr, short, ZERO } from "../utils/format";

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="cc-label">
      <span className="font-medium text-text/90">{label}</span>
      {children}
      {error ? <span className="text-xs text-danger">{error}</span> : hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

const num = (v: string) => {
  try {
    return v.trim() === "" ? 0n : parseEther(v.trim());
  } catch {
    return -1n;
  }
};

export default function CreateLaunch() {
  const { address } = useAccount();
  const navigate = useNavigate();
  const coreSigner = useCoreSigner();
  const tx = useTx();

  const [f, setF] = useState({
    name: "BNB DOGE",
    symbol: "BDOGE",
    description: "A permissioned meme launch: only verified wallets can hold it.",
    image: "",
    maxSupply: "1000000000",
    saleAmount: "800000000",
    raiseAmount: "10",
    maxBalance: "50000000",
    maxHolders: "0",
    transferPolicy: 0,
    complianceAgent: (deployment?.demoAccounts.admin as string) ?? "",
    maxBuyPerTx: "0",
    maxCumulativeBuy: "0",
    buyFeeBps: "0",
    sellFeeBps: "0",
    feeRecipient: "",
  });
  const [restricted, setRestricted] = useState<number[]>([408]);
  const [addCountry, setAddCountry] = useState(364);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  // Mirrors ComplianceCurvePresetValidator so problems show before anything is signed.
  const errors = useMemo(() => {
    const e: Partial<Record<keyof typeof f, string>> = {};
    const supply = num(f.maxSupply), sale = num(f.saleAmount), raise = num(f.raiseAmount), maxBal = num(f.maxBalance), maxBuy = num(f.maxBuyPerTx);
    if (!f.name.trim()) e.name = "Required";
    if (!/^[A-Za-z0-9]{1,12}$/.test(f.symbol)) e.symbol = "1–12 letters or digits";
    if (supply <= 0n) e.maxSupply = "Must be above 0";
    if (sale <= 0n || (supply > 0n && sale > supply)) e.saleAmount = "Must be above 0 and at most the supply";
    if (raise <= 0n) e.raiseAmount = "Must be above 0";
    if (maxBal < 0n || (maxBal > 0n && (maxBal < parseEther("1") || maxBal > supply))) e.maxBalance = "0 for none, otherwise between 1 token and the supply";
    if (!/^\d+$/.test(f.maxHolders)) e.maxHolders = "Whole number";
    if (f.complianceAgent && !isAddress(f.complianceAgent)) e.complianceAgent = "Not an address";
    if (maxBuy < 0n || (maxBal > 0n && maxBuy > maxBal)) e.maxBuyPerTx = "Cannot exceed the wallet cap";
    if (maxBuy > sale) e.maxBuyPerTx = "Cannot exceed the sale amount";
    for (const k of ["buyFeeBps", "sellFeeBps"] as const) if (!/^\d+$/.test(f[k]) || Number(f[k]) > 1000) e[k] = "0–1000 bps";
    if ((Number(f.buyFeeBps) > 0 || Number(f.sellFeeBps) > 0) && !isAddress(f.feeRecipient)) e.feeRecipient = "Required when a fee is set";
    return e;
  }, [f]);
  const valid = Object.keys(errors).length === 0;
  const isSigner = !!address && sameAddr(coreSigner.data, address);

  async function launch() {
    if (!address || !deployment) return;
    const createArgs = encodeCreateArgs({
      presetId,
      name: f.name.trim(),
      symbol: f.symbol.trim().toUpperCase(),
      tokenUri: metadataUri({ name: f.name, symbol: f.symbol, description: f.description, image: f.image }),
      maxSupply: num(f.maxSupply),
      saleAmount: num(f.saleAmount),
      raiseAmount: num(f.raiseAmount),
      quoteAsset: deployment.contracts.wbnb,
      compliance: {
        identityRegistry: deployment.contracts.identityRegistry,
        complianceAgent: (f.complianceAgent || ZERO) as Address,
        requireVerification: true,
        maxBalance: num(f.maxBalance),
        maxHolders: BigInt(f.maxHolders),
        restrictedCountries: restricted,
        transferPolicy: f.transferPolicy,
      },
      trade: {
        maxBuyPerTx: num(f.maxBuyPerTx),
        maxSellPerTx: 0n,
        maxCumulativeBuy: num(f.maxCumulativeBuy),
        buyFeeBps: Number(f.buyFeeBps),
        sellFeeBps: Number(f.sellFeeBps),
        feeRecipient: (f.feeRecipient || ZERO) as Address,
      },
    });
    const receipt = await tx.run("Sign the launch authorisation…", async (progress) => {
      const signature = await signMessage(wagmiConfig, { account: address, message: { raw: createDigest(chain.id, address, createArgs) } });
      progress("Deploying token and modules through OpenFour Core…");
      return sendTx({ address: deployment!.contracts.core, abi: coreAbi, functionName: "createToken", args: [createArgs, signature], account: address });
    });
    if (!receipt) return;
    for (const log of receipt.logs) {
      try {
        const ev = decodeEventLog({ abi: coreAbi, data: log.data, topics: log.topics });
        if (ev.eventName === "TokenCreated") return navigate(`/token/${(ev.args as any).token}`);
      } catch {
        /* other contract */
      }
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="cc-title">Create a launch with rules</h1>
        <p className="cc-lede !mb-0">
          Deploys a <code>ComplianceToken</code> and its OpenFour modules in one Core transaction. The rules you set here are stored in the token and enforced on every transfer.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Panel title="1. Basic information">
            <div className="cc-grid cc-grid-2">
              <Field label="Token name" error={errors.name}><input className="cc-input" value={f.name} onChange={set("name")} /></Field>
              <Field label="Symbol" error={errors.symbol}><input className="cc-input uppercase" value={f.symbol} onChange={set("symbol")} /></Field>
              <Field label="Description"><input className="cc-input" value={f.description} onChange={set("description")} /></Field>
              <Field label="Logo URL" hint="Optional. Stored in the token's metadata URI."><input className="cc-input" placeholder="https://…" value={f.image} onChange={set("image")} /></Field>
            </div>
          </Panel>

          <Panel title="2. Token and curve">
            <div className="cc-grid cc-grid-2">
              <Field label="Total supply" error={errors.maxSupply}><input className="cc-input num" value={f.maxSupply} onChange={set("maxSupply")} /></Field>
              <Field label="Sale allocation" hint="Tokens sold on the curve; the rest stays in the vault." error={errors.saleAmount}><input className="cc-input num" value={f.saleAmount} onChange={set("saleAmount")} /></Field>
              <Field label="Raise target (BNB)" hint="Quote raised if the whole allocation sells." error={errors.raiseAmount}><input className="cc-input num" value={f.raiseAmount} onChange={set("raiseAmount")} /></Field>
              <Field label="Quote asset" hint="One quote asset in the MVP."><input className="cc-input" value={`WBNB (${short(deployment?.contracts.wbnb)})`} disabled /></Field>
            </div>
            <p className="mt-3 text-xs">Curve: the standard OpenFour bonding curve (reused, no parameters). When the sale sells out, the launch settles: the raise is paid to you and no DEX pool is created.</p>
          </Panel>

          <Panel title="3. Compliance rules" brand>
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-cc border border-line p-3 text-sm">
                <Lock size={16} className="mt-0.5 text-brand" />
                <div>
                  <div className="font-semibold text-text">Verified identity required</div>
                  <div className="text-xs">Mandatory on this preset. Receivers, buyers and sellers must hold KYC_VERIFIED, COUNTRY_ELIGIBLE and INVESTOR_ELIGIBLE claims from the trusted issuer.</div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[13px] font-medium text-text/90">Restricted countries</div>
                <div className="flex flex-wrap items-center gap-2">
                  {restricted.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1 rounded-full border border-line-muted bg-saddle/5 py-1 pl-3 pr-1.5 text-xs text-text">
                      {countryName(c)}
                      <button aria-label={`Remove ${countryName(c)}`} onClick={() => setRestricted((r) => r.filter((x) => x !== c))} className="rounded-full p-0.5 hover:bg-saddle/10"><X size={12} /></button>
                    </span>
                  ))}
                  <select className="cc-select !h-9 !w-auto !text-sm" value={addCountry} onChange={(e) => setAddCountry(Number(e.target.value))} aria-label="Country to restrict">
                    {COUNTRY_OPTIONS.filter((c) => !restricted.includes(c.code)).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                  <button className="cc-btn cc-btn-sm" onClick={() => !restricted.includes(addCountry) && setRestricted((r) => [...r, addCountry])}>Add</button>
                </div>
              </div>

              <div className="cc-grid cc-grid-2">
                <Field label="Max tokens per wallet" hint="0 = no limit. Applies to buys and incoming transfers." error={errors.maxBalance}><input className="cc-input num" value={f.maxBalance} onChange={set("maxBalance")} /></Field>
                <Field label="Max holders" hint="0 = no limit." error={errors.maxHolders}><input className="cc-input num" value={f.maxHolders} onChange={set("maxHolders")} /></Field>
                <Field label="Compliance agent" hint="Can freeze, pause and force-transfer. You are always an agent." error={errors.complianceAgent}><input className="cc-input font-mono !text-sm" value={f.complianceAgent} onChange={set("complianceAgent")} placeholder="0x… (optional)" /></Field>
                <Field label="Transfer policy">
                  <select className="cc-select" value={f.transferPolicy} onChange={(e) => setF((s) => ({ ...s, transferPolicy: Number(e.target.value) }))}>
                    <option value={0}>Permissioned: verified wallets can transfer</option>
                    <option value={1}>Locked: curve buys and sells only</option>
                  </select>
                </Field>
              </div>
            </div>
          </Panel>

          <Panel title="4. Trading limits and fees">
            <div className="cc-grid cc-grid-2">
              <Field label="Max tokens per buy" hint="0 = no limit." error={errors.maxBuyPerTx}><input className="cc-input num" value={f.maxBuyPerTx} onChange={set("maxBuyPerTx")} /></Field>
              <Field label="Lifetime buy cap per investor" hint="0 = none. Selling does not reset it."><input className="cc-input num" value={f.maxCumulativeBuy} onChange={set("maxCumulativeBuy")} /></Field>
              <Field label="Creator buy fee (bps)" error={errors.buyFeeBps}><input className="cc-input num" value={f.buyFeeBps} onChange={set("buyFeeBps")} /></Field>
              <Field label="Creator sell fee (bps)" error={errors.sellFeeBps}><input className="cc-input num" value={f.sellFeeBps} onChange={set("sellFeeBps")} /></Field>
              <Field label="Fee recipient" error={errors.feeRecipient}><input className="cc-input font-mono !text-sm" value={f.feeRecipient} onChange={set("feeRecipient")} placeholder="0x…" /></Field>
            </div>
          </Panel>
        </div>

        <div className="lg:sticky lg:top-24 lg:self-start">
          <Panel title="Review">
            <Row label="Token">{f.name || "—"} (${f.symbol.toUpperCase()})</Row>
            <Row label="Supply / sale">{fmt(num(f.maxSupply), 18, 0)} / {fmt(num(f.saleAmount), 18, 0)}</Row>
            <Row label="Raise target">{f.raiseAmount} BNB</Row>
            <Row label="Verification">Required</Row>
            <Row label="Restricted">{restricted.length ? restricted.join(", ") : "None"}</Row>
            <Row label="Wallet cap">{num(f.maxBalance) > 0n ? fmt(num(f.maxBalance), 18, 0) : "None"}</Row>
            <Row label="Holder cap">{f.maxHolders === "0" ? "None" : f.maxHolders}</Row>
            <Row label="Transfers">{f.transferPolicy === 1 ? "Locked" : "Permissioned"}</Row>
            <Row label="Modules">token.compliance, trade.compliance, data.compliance, migrate.compliance_settlement</Row>
            <Row label="Create fee">0 (gas only)</Row>
            <div className="mt-4 space-y-3">
              {address && coreSigner.data && !isSigner && (
                <WarnNotice>
                  OpenFour Core only creates tokens with a signature from its signer ({short(coreSigner.data)}). On a developer fork that is the fork owner's wallet. Connect it to launch.
                </WarnNotice>
              )}
              <button className="cc-btn cc-btn-primary w-full" disabled={!address || !valid || tx.busy || !isSigner} onClick={launch}>
                {tx.busy ? <Spinner /> : <Rocket size={16} />} {address ? "Sign and launch" : "Connect a wallet"}
              </button>
              <TxStatus state={tx.state} success="Launched" />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
