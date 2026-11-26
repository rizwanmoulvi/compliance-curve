import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Palette } from "lucide-react";
import { useAccount } from "wagmi";
import { chain, isConfigured, isLocal, NETWORK } from "../config";
import { WalletButton } from "./WalletButton";
import { useIdentity } from "../hooks/data";
import { SheriffStar, VerifiedPill } from "./ui";
import { setLook, useLook } from "../utils/look";

const NAV = [
  { to: "/", label: "Launches", end: true },
  { to: "/create", label: "Create launch" },
  { to: "/verify", label: "Get verified" },
  { to: "/admin", label: "Sheriff's office" },
];

function Logo() {
  return (
    <NavLink to="/" className="flex items-center gap-2.5 no-underline" aria-label="Compliance Curve home">
      <SheriffStar size={30} className="shrink-0" outline="var(--cc-brass-light)" />
      <span className="leading-none">
        <span className="block whitespace-nowrap font-display text-[17px] text-paper sm:text-[21px]">Compliance Curve</span>
        <span className="mt-1 hidden text-[12px] text-brass-light sm:block">Law and order for meme launches</span>
      </span>
    </NavLink>
  );
}

function NavItem({ to, end, label }: { to: string; end?: boolean; label: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `whitespace-nowrap rounded-cc px-3 py-1.5 text-[15px] font-semibold no-underline transition-colors ${
          isActive ? "bg-paper text-saddle" : "text-paper/85 hover:bg-white/10 hover:text-paper"
        }`
      }
    >
      {label}
    </NavLink>
  );
}

/** Switches between the frontier theme and the OpenFour website look (developer/frontend-style). */
function LookToggle() {
  const look = useLook();
  const official = look === "official";
  return (
    <button
      type="button"
      onClick={() => setLook(official ? "frontier" : "official")}
      aria-pressed={official}
      aria-label={official ? "Switch to the frontier look" : "Switch to the official OpenFour look"}
      title={official ? "Switch to the frontier look" : "Switch to the official OpenFour look"}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-cc border border-paper/30 p-2 text-[13px] font-semibold text-paper/85 hover:bg-white/10 hover:text-paper sm:px-2.5 sm:py-1.5"
    >
      <Palette size={15} aria-hidden />
      <span className="hidden sm:inline">{official ? "Frontier look" : "OpenFour look"}</span>
    </button>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { address } = useAccount();
  const identity = useIdentity(address);
  return (
    <div className="cc-page">
      <div className="bg-danger px-4 py-1.5 text-center text-[13px] text-paper">
        Practice town: verification is a mock issuer, not real KYC. Synthetic identities on {isLocal ? "a local test chain" : chain.name}. Unaudited code.
      </div>
      <header className="cc-wood sticky top-0 z-20 border-b-4 border-brass bg-saddle">
        <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-4">
          <div className="flex items-center gap-8">
            <Logo />
            <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
              {NAV.map((n) => <NavItem key={n.to} {...n} />)}
            </nav>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <LookToggle />
            {address && <span className="hidden rounded-cc bg-paper p-0.5 sm:inline-flex"><VerifiedPill verified={identity.data?.verified} /></span>}
            <WalletButton />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2.5 lg:hidden" aria-label="Main mobile">
          {NAV.map((n) => <NavItem key={n.to} {...n} />)}
        </nav>
      </header>
      <main className="cc-main">
        {isConfigured ? (
          children
        ) : (
          <div className="cc-panel cc-notice mx-auto mt-10 max-w-xl">
            <h1 className="cc-title">This town hasn't been built yet</h1>
            <p className="cc-lede !mb-0">
              {NETWORK === "local" ? (
                <>Start a node with <code>npx hardhat node</code>, then run <code>npm run local:up</code> in the project root. It writes <code>frontend/src/config/deployment.local.json</code>.</>
              ) : (
                <>Run <code>scripts/deploy-compliance.ts</code> and <code>scripts/register-preset.ts</code> against your OpenFour fork. They write <code>frontend/src/config/deployment.bsctestnet.json</code>.</>
              )}
            </p>
          </div>
        )}
      </main>
      <footer className="border-t-2 border-saddle/30">
        <div className="mx-auto flex max-w-[1180px] flex-wrap justify-between gap-2 px-4 py-6 text-[13px] text-muted">
          <span>Compliance Curve, a permissioned launch mechanism built on OpenFour.</span>
          <span>Hackathon build. Not production.</span>
        </div>
      </footer>
    </div>
  );
}
