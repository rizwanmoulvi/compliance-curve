import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Lock, Plus, Search } from "lucide-react";
import { useAllLaunchStates, useLaunches, type Launch, type LaunchState } from "../hooks/data";
import { Empty, Pill, Progress, SheriffStar, Spinner, TokenAvatar } from "../components/ui";
import { bnb, compact, pct, PHASES, price } from "../utils/format";
import desert from "../assets/desert.svg";
import outlawBot from "../assets/outlaw-bot.svg";
import outlawWhale from "../assets/outlaw-whale.svg";
import outlawBandit from "../assets/outlaw-bandit.svg";

/** What the token contract enforces, posted as the law of the town. */
const LAWS = [
  { title: "Verified wallets only", body: "Buyers, sellers and anyone receiving tokens need ID claims from a trusted issuer." },
  { title: "Restricted countries stay out", body: "Each launch can bar wallets registered in listed countries." },
  { title: "No whales, no crowds", body: "Caps on tokens per wallet and on the number of holders." },
  { title: "The sheriff can step in", body: "Compliance agents can freeze a wallet or pause trading." },
  { title: "Nobody skips town", body: "No open DEX at the end. A sold-out launch settles, the raise goes to the creator, and the rules keep applying." },
];

/** The usual meme-launch outlaws, and the rule in the token contract that keeps each one out. */
const OUTLAWS = [
  {
    art: outlawBot,
    name: "The sniper bot",
    crime: "Buys the first block with a thousand fresh wallets, then dumps on everyone who came after.",
    stopped: "A wallet without verified ID claims can't buy, sell or receive the token.",
  },
  {
    art: outlawWhale,
    name: "The whale",
    crime: "Hoovers up the supply early, then sets the price for the rest of town.",
    stopped: "Caps on tokens per wallet, per buy and per buyer over the whole sale.",
  },
  {
    art: outlawBandit,
    name: "The bag thief",
    crime: "Drains a holder's wallet and rides off with the tokens.",
    stopped: "Agents can freeze the thief's wallet and force the tokens back.",
  },
];

function WantedBoard() {
  return (
    <section aria-labelledby="wanted">
      <div className="mb-5 border-b-2 border-saddle pb-3">
        <h2 id="wanted" className="font-display text-[30px] leading-none text-saddle">Not welcome in this town</h2>
        <p className="mt-2 max-w-[70ch] text-muted">
          The usual meme-launch outlaws, and the rule in the token contract that turns each one away.
        </p>
      </div>
      <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {OUTLAWS.map((o, i) => (
          <li
            key={o.name}
            className="cc-poster cc-paper-grain relative border-2 border-saddle bg-paper px-5 pb-5 pt-6 shadow-[4px_4px_0_var(--cc-saddle)]"
            style={{ transform: `rotate(${[-0.8, 0.5, -0.3][i]}deg)` }}
          >
            <span className="absolute left-1/2 top-2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-saddle" aria-hidden />
            <div className="text-center font-display text-[40px] leading-none text-saddle">Wanted</div>
            <div className="mt-1 text-center text-sm text-muted">for crimes against fair launches</div>
            <div className="mx-auto mt-4 border-y-2 border-saddle py-3">
              <img src={o.art} alt="" width={200} height={180} className="cc-art mx-auto h-auto w-full max-w-[220px]" />
            </div>
            <h3 className="mt-4 text-center font-display text-[24px] leading-tight text-saddle">{o.name}</h3>
            <p className="mt-2 text-[15px] text-text">{o.crime}</p>
            <div className="mt-4 border-t border-dashed border-line-strong pt-3">
              <div className="flex items-center gap-1.5 font-bold text-danger">
                <SheriffStar size={15} /> Turned away by the contract
              </div>
              <p className="mt-1 text-[15px] text-muted">{o.stopped}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Horizon() {
  return (
    <div className="cc-art relative left-1/2 -my-2 w-screen -translate-x-1/2" aria-hidden>
      <img src={desert} alt="" className="block h-[clamp(120px,16vw,230px)] w-full object-cover object-right-bottom" />
    </div>
  );
}

function Hero() {
  return (
    <section className="grid items-center gap-8 pb-4 pt-2 lg:grid-cols-[1.4fr_1fr]">
      <div>
        <h1 className="font-display text-[clamp(42px,6.3vw,78px)] leading-[1.02] text-saddle">
          No more meme <br className="hidden sm:block" />
          Wild West.
        </h1>
        <p className="mt-6 max-w-[54ch] text-[18px] leading-relaxed text-text">
          Meme launches have run on rugs, sniper bots and anything-goes trading. On Compliance Curve only verified wallets can buy,
          sell or hold a token, and the token contract checks every trade and transfer, even when someone skips this site.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <Link to="/create" className="cc-btn cc-btn-primary">
            <Plus size={17} /> Create launch
          </Link>
          <Link to="/verify" className="cc-btn">
            Get verified
          </Link>
        </div>
      </div>

      <aside className="cc-posted cc-paper-grain relative rounded-cc-lg border-[3px] border-double border-saddle bg-paper p-6 shadow-[6px_6px_0_var(--cc-saddle)] sm:p-7" aria-labelledby="laws">
        {/* Nail heads */}
        <span className="absolute left-3 top-3 h-2.5 w-2.5 rounded-full bg-saddle" aria-hidden />
        <span className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-saddle" aria-hidden />
        <div className="flex items-center justify-between gap-4 border-b-2 border-saddle pb-3">
          <h2 id="laws" className="font-display text-[28px] leading-tight text-saddle">Law of this town</h2>
          <SheriffStar size={52} />
        </div>
        <ul className="mt-4 space-y-3.5">
          {LAWS.map((law) => (
            <li key={law.title} className="flex gap-3">
              <SheriffStar size={16} className="mt-1 shrink-0" />
              <div>
                <div className="font-bold text-saddle">{law.title}</div>
                <div className="text-[15px] text-muted">{law.body}</div>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-5 border-t border-line pt-3 text-[13px] italic text-muted">
          Enforced by the token contract on BNB Smart Chain, not by this website.
        </p>
      </aside>
    </section>
  );
}

function LaunchCard({ l, s }: { l: Launch; s?: LaunchState }) {
  const sold = s ? l.saleAmount - s.remainingForSale : 0n;
  const progress = s ? pct(sold, l.saleAmount) : 0;
  const restricted = s?.compliance.restrictedCountries.length ?? 0;
  return (
    <Link
      to={`/token/${l.token}`}
      className="cc-panel group block text-text no-underline transition-colors hover:border-saddle hover:bg-shade"
      aria-label={`${l.name} (${l.symbol})`}
    >
      <div className="flex items-start gap-3">
        <TokenAvatar symbol={l.symbol} size={46} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate font-display text-[20px] leading-tight text-saddle">{l.name}</h3>
            {s && <Pill tone={s.phase === 1 ? "ok" : "neutral"}>{PHASES[s.phase]}</Pill>}
          </div>
          <div className="text-sm text-muted">${l.symbol}</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {s?.compliance.requireVerification && (
          <span className="inline-flex items-center gap-1 rounded-cc border border-saddle bg-brass/30 px-2 py-0.5 text-xs font-bold text-saddle">
            <SheriffStar size={13} /> Verified only
          </span>
        )}
        {s && s.compliance.maxBalance > 0n && <Pill>Max {compact(s.compliance.maxBalance)} per wallet</Pill>}
        {restricted > 0 && <Pill>{restricted} restricted {restricted === 1 ? "country" : "countries"}</Pill>}
        {s?.compliance.transferPolicy === 1 && <Pill tone="warn" icon={<Lock size={11} />}>Transfers locked</Pill>}
        {s?.compliance.paused && <Pill tone="bad">Paused</Pill>}
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
        <div>
          <dt className="text-muted">Price</dt>
          <dd className="num font-semibold">{price(s?.lastPrice)}</dd>
        </div>
        <div>
          <dt className="text-muted">Raised (BNB)</dt>
          <dd className="num font-semibold">{bnb(s?.totalRaised, 3)} / {bnb(l.raiseAmount, 2)}</dd>
        </div>
        <div>
          <dt className="text-muted">Holders</dt>
          <dd className="num font-semibold">{s ? s.compliance.holderCount.toString() : "—"}</dd>
        </div>
      </dl>
      <div className="mt-3">
        <div className="mb-1 flex justify-between text-xs text-muted">
          <span>Sold on the curve</span>
          <span className="num">{progress.toFixed(2)}%</span>
        </div>
        <Progress value={progress} />
      </div>
    </Link>
  );
}

export default function Discover() {
  const launches = useLaunches();
  const states = useAllLaunchStates(launches.data);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "trading" | "closed">("all");

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (launches.data ?? []).filter((l) => {
      const s = states.data?.[l.token];
      if (term && !`${l.name} ${l.symbol} ${l.token}`.toLowerCase().includes(term)) return false;
      if (filter === "trading" && s?.phase !== 1) return false;
      if (filter === "closed" && s?.phase === 1) return false;
      return true;
    });
  }, [launches.data, states.data, q, filter]);

  return (
    <div className="space-y-10">
      <div>
        <Hero />
        <Horizon />
      </div>

      <section aria-labelledby="board">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b-2 border-saddle pb-3">
          <h2 id="board" className="font-display text-[30px] leading-none text-saddle">
            Launches in town {launches.data && <span className="font-sans text-lg text-muted">({list.length})</span>}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                className="cc-input !h-10 w-60 !pl-9 !text-sm"
                placeholder="Search name, symbol, address"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search launches"
              />
            </div>
            <div className="flex rounded-cc border-[1.5px] border-saddle bg-paper p-0.5" role="group" aria-label="Filter">
              {(["all", "trading", "closed"] as const).map((f) => (
                <button key={f} className="cc-tab !py-1.5 capitalize" data-active={filter === f} onClick={() => setFilter(f)}>
                  {f}
                </button>
              ))}
            </div>
          </div>
        </div>

        {launches.isLoading ? (
          <div className="flex items-center gap-2 text-sm"><Spinner /> Reading launches from the chain…</div>
        ) : launches.error ? (
          <Empty>Could not read launches: {(launches.error as Error).message}</Empty>
        ) : list.length === 0 ? (
          <Empty>No launches match. <Link to="/create">Create the first one.</Link></Empty>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((l) => (
              <LaunchCard key={l.token} l={l} s={states.data?.[l.token]} />
            ))}
          </div>
        )}
      </section>

      <WantedBoard />
    </div>
  );
}
