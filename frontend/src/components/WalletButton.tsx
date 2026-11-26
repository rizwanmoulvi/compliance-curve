import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { ChevronDown, LogOut, Users, Wallet } from "lucide-react";
import { DEMO_ROLES, chain, deployment, isLocal } from "../config";
import { demoAccountList } from "../config/wagmi";
import { short, sameAddr } from "../utils/format";

export function roleOf(address?: string) {
  if (!address || !deployment) return undefined;
  return DEMO_ROLES.find((r) => sameAddr(deployment!.demoAccounts[r.key], address));
}

export function WalletButton() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const injected = connectors.find((c) => c.type === "injected");
  const demo = connectors.filter((c) => c.type === "mock");
  const role = roleOf(address);

  const pickDemo = (account: string) => {
    const idx = demoAccountList.findIndex((a) => sameAddr(a, account));
    const connector = demo[idx];
    if (!connector) return;
    setOpen(false);
    if (isConnected) disconnect(undefined, { onSettled: () => connect({ connector }) });
    else connect({ connector });
  };

  return (
    <div className="relative" ref={ref}>
      {isConnected && chainId !== chain.id ? (
        <button className="cc-btn cc-btn-sm cc-btn-danger" onClick={() => switchChain({ chainId: chain.id })}>
          Switch to {chain.name}
        </button>
      ) : (
        <button className="cc-btn cc-btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
          <Wallet size={15} className="hidden sm:block" />
          {isConnected ? (
            <span className="flex items-center gap-2">
              {role && <span className="hidden whitespace-nowrap text-brand sm:inline">{role.label}</span>}
              <span className="whitespace-nowrap font-mono text-muted">{short(address)}</span>
            </span>
          ) : isPending ? (
            "Connecting…"
          ) : (
            <span className="whitespace-nowrap">Connect<span className="hidden sm:inline"> wallet</span></span>
          )}
          <ChevronDown size={14} className="text-muted" />
        </button>
      )}

      {open && (
        <div role="menu" className="cc-fade absolute right-0 z-30 mt-2 w-80 rounded-cc-lg border border-line-strong bg-aside p-2 shadow-2xl">
          {injected && (
            <button
              role="menuitem"
              className="flex w-full items-center gap-3 rounded-cc px-3 py-2.5 text-left text-sm text-text hover:bg-saddle/5"
              onClick={() => {
                setOpen(false);
                if (isConnected) disconnect(undefined, { onSettled: () => connect({ connector: injected }) });
                else connect({ connector: injected });
              }}
            >
              <Wallet size={16} className="text-brand" /> Browser wallet
            </button>
          )}

          {isLocal && demo.length > 0 && (
            <>
              <div className="mt-1 flex items-center gap-2 border-t border-line px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">
                <Users size={13} /> Demo accounts (local node)
              </div>
              {DEMO_ROLES.map((r) => {
                const a = deployment?.demoAccounts[r.key];
                if (!a) return null;
                const active = sameAddr(a, address);
                return (
                  <button
                    key={r.key}
                    role="menuitem"
                    onClick={() => pickDemo(a)}
                    className={`flex w-full items-start justify-between gap-3 rounded-cc px-3 py-2 text-left hover:bg-saddle/5 ${active ? "bg-brand/10" : ""}`}
                  >
                    <span>
                      <span className={`block text-sm font-semibold ${active ? "text-brand" : "text-text"}`}>{r.label}</span>
                      <span className="block text-xs text-muted">{r.hint}</span>
                    </span>
                    <span className="mt-0.5 font-mono text-xs text-muted">{short(a)}</span>
                  </button>
                );
              })}
            </>
          )}

          {isConnected && (
            <button
              role="menuitem"
              className="mt-1 flex w-full items-center gap-3 rounded-cc border-t border-line px-3 py-2.5 text-left text-sm text-muted hover:bg-saddle/5"
              onClick={() => {
                disconnect();
                setOpen(false);
              }}
            >
              <LogOut size={15} /> Disconnect
            </button>
          )}
        </div>
      )}
    </div>
  );
}
