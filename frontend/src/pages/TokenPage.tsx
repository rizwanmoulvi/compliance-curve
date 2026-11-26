import { Link, useParams } from "react-router-dom";
import { useAccount } from "wagmi";
import type { Address } from "viem";
import { ArrowLeft, Lock, ShieldCheck, Snowflake } from "lucide-react";
import { deployment } from "../config";
import { useActivity, useHolding, useIdentity, useLaunch, useLaunchState, useMigratePolicy, useTradeConfig } from "../hooks/data";
import { TradePanel } from "../components/TradePanel";
import { PriceChart } from "../components/PriceChart";
import { Activity } from "../components/Activity";
import { AddressLink, Empty, Panel, Pill, Progress, Row, RuleNotice, Spinner, Stat, SuccessNotice, TokenAvatar, TxLink, VerifiedPill } from "../components/ui";
import { countryName } from "../utils/countries";
import { bnb, compact, fmt, pct, PHASES, price } from "../utils/format";

export default function TokenPage() {
  const { address: tokenParam } = useParams();
  const { address } = useAccount();
  const { launch, isLoading } = useLaunch(tokenParam as Address);
  const state = useLaunchState(launch);
  const holding = useHolding(launch, address);
  const identity = useIdentity(address);
  const activity = useActivity(launch);
  const tradeCfg = useTradeConfig(launch);
  const migrate = useMigratePolicy(launch);

  if (isLoading) return <div className="flex items-center gap-2 text-sm"><Spinner /> Loading launch…</div>;
  if (!launch) return <Empty>No Compliance Curve launch at {tokenParam}. <Link to="/">Back to launches</Link></Empty>;

  const s = state.data;
  const cs = s?.compliance;
  const sold = s ? launch.saleAmount - s.remainingForSale : 0n;
  const h = holding.data;

  return (
    <div className="space-y-5">
      <Link to="/" className="inline-flex items-center gap-1.5 text-sm"><ArrowLeft size={15} /> All launches</Link>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <TokenAvatar symbol={launch.symbol} size={56} />
          <div>
            <h1 className="cc-title !mb-1 flex items-center gap-3">
              {launch.name} <span className="text-base font-semibold text-muted">${launch.symbol}</span>
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <AddressLink address={launch.token} />
              {s && <Pill tone={s.phase === 1 ? "ok" : "neutral"}>{PHASES[s.phase]}</Pill>}
              {cs?.paused && <Pill tone="bad">Paused</Pill>}
              <Pill tone="ok" icon={<ShieldCheck size={12} />}>token.compliance</Pill>
            </div>
          </div>
        </div>
      </div>

      <div className="cc-panel grid grid-cols-2 gap-5 md:grid-cols-5">
        <Stat label="Price (BNB)" value={price(s?.lastPrice)} />
        <Stat label="Raised" value={`${bnb(s?.totalRaised)} BNB`} sub={`of ${bnb(launch.raiseAmount, 2)} target`} />
        <Stat label="Sold" value={compact(sold)} sub={`of ${compact(launch.saleAmount)} for sale`} />
        <Stat label="Holders" value={cs ? cs.holderCount.toString() : "—"} sub={cs && cs.maxHolders > 0n ? `limit ${cs.maxHolders}` : "no limit"} />
        <Stat label="Supply" value={compact(launch.maxSupply)} />
        <div className="col-span-2 md:col-span-5">
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>Bonding curve progress</span>
            <span className="num">{s ? pct(sold, launch.saleAmount).toFixed(2) : "0"}%</span>
          </div>
          <Progress value={s ? pct(sold, launch.saleAmount) : 0} />
        </div>
      </div>

      {s?.phase === 3 && migrate.data?.settles && (
        <SuccessNotice>
          <strong>Sold out and settled.</strong> The {bnb(s.totalRaised)} BNB raise was paid to the creator by the settlement module, in the
          buy that sold out. There is no DEX pool: the token still moves only between eligible wallets.
        </SuccessNotice>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-5">
          <Panel title="Price">
            <PriceChart trades={activity.data?.trades ?? []} current={s?.lastPrice} />
          </Panel>

          <Panel title="Activity">
            {activity.isLoading ? <div className="flex gap-2 text-sm"><Spinner /> Reading events…</div> : <Activity trades={activity.data?.trades ?? []} events={activity.data?.events ?? []} />}
          </Panel>

          <Panel title="Contracts">
            <Row label="Token (ComplianceToken)"><AddressLink address={launch.token} /></Row>
            <Row label="Vault (StandardVault)"><AddressLink address={launch.vault} /></Row>
            <Row label="Curve"><AddressLink address={launch.curve} /></Row>
            <Row label="Trade (ComplianceTradeModule)"><AddressLink address={launch.trade} /></Row>
            <Row label="Custom data"><AddressLink address={launch.customData} /></Row>
            <Row label={migrate.data?.settles ? "Migrate (settlement)" : "Migrate (legacy, locked)"}><AddressLink address={launch.migrate} /></Row>
            <Row label="Identity registry (ERC-3643)"><AddressLink address={cs?.identityRegistry} /></Row>
            <Row label="OpenFour Core"><AddressLink address={deployment?.contracts.core} /></Row>
            <Row label="Creator"><AddressLink address={launch.creator} /></Row>
            <Row label="Created in"><TxLink hash={launch.txHash} /></Row>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Your papers" brand>
            {!address ? (
              <p className="text-sm">Connect a wallet to see whether the contract will let it trade this token.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <VerifiedPill verified={identity.data?.verified} />
                  {h?.frozen && <Pill tone="bad" icon={<Snowflake size={12} />}>Frozen</Pill>}
                </div>
                <Row label="Registered country">{identity.data ? countryName(identity.data.country) : "—"}</Row>
                <Row label="Balance">{fmt(h?.balance, 18, 2)} {launch.symbol}</Row>
                {h && h.frozenTokens > 0n && <Row label="Partially frozen">{fmt(h.frozenTokens, 18, 2)}</Row>}
                {cs && cs.maxBalance > 0n && h && <Row label="Room under wallet cap">{fmt(cs.maxBalance > h.balance ? cs.maxBalance - h.balance : 0n, 18, 0)}</Row>}
                {h?.buyBlock ? (
                  <RuleNotice error={h.buyBlock} title="Can't buy" />
                ) : h ? (
                  <SuccessNotice>Your papers are in order. This wallet passes every rule for buying.</SuccessNotice>
                ) : null}
                {identity.data && !identity.data.verified && (
                  <Link to="/verify" className="cc-btn cc-btn-sm w-full">Get verified</Link>
                )}
              </div>
            )}
          </Panel>

          <Panel title="Trade">
            <TradePanel launch={launch} state={s} holding={h} />
          </Panel>

          <Panel title="Law for this launch">
            {cs ? (
              <div>
                <Row label="Identity verification">{cs.requireVerification ? "Required (ERC-3643 claims)" : "Not required"}</Row>
                <Row label="Required claims">KYC_VERIFIED, COUNTRY_ELIGIBLE, INVESTOR_ELIGIBLE</Row>
                <Row label="Restricted countries">
                  {cs.restrictedCountries.length ? cs.restrictedCountries.map((c) => countryName(c)).join(", ") : "None"}
                </Row>
                <Row label="Max per wallet">{cs.maxBalance > 0n ? `${fmt(cs.maxBalance, 18, 0)} ${launch.symbol}` : "No limit"}</Row>
                <Row label="Max holders">{cs.maxHolders > 0n ? cs.maxHolders.toString() : "No limit"}</Row>
                <Row label="Transfers">
                  {cs.transferPolicy === 1 ? <span className="inline-flex items-center gap-1"><Lock size={12} /> Curve buys and sells only</span> : "Between eligible wallets"}
                </Row>
                {tradeCfg.data && (
                  <>
                    <Row label="Max per buy">{tradeCfg.data.maxBuyPerTx > 0n ? fmt(tradeCfg.data.maxBuyPerTx, 18, 0) : "No limit"}</Row>
                    <Row label="Lifetime buy cap">{tradeCfg.data.maxCumulativeBuy > 0n ? fmt(tradeCfg.data.maxCumulativeBuy, 18, 0) : "No limit"}</Row>
                    <Row label="Creator fee">{tradeCfg.data.buyFeeBps / 100}% buy, {tradeCfg.data.sellFeeBps / 100}% sell</Row>
                  </>
                )}
                <Row label="When sold out">{migrate.data?.settles ? "Settles: the raise goes to the creator, no DEX pool" : "Stays in the vault (launch created before settlement)"}</Row>
                <Row label="Owner"><AddressLink address={cs.owner} /></Row>
              </div>
            ) : (
              <Spinner />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
