import { useState, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Hand, Loader2 } from "lucide-react";
import type { Address, Hash } from "viem";
import { explorer } from "../config";
import { short } from "../utils/format";
import type { DecodedError } from "../utils/errors";
import tumbleweed from "../assets/tumbleweed.svg";

export function Panel({ title, action, children, brand, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; brand?: boolean; className?: string }) {
  return (
    <section className={`cc-panel ${brand ? "cc-notice" : ""} ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-[17px] font-bold text-saddle">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

type Tone = "ok" | "bad" | "warn" | "neutral";
const toneClass: Record<Tone, string> = {
  ok: "border-sage/50 bg-sage/10 text-sage",
  bad: "border-danger/50 bg-danger/10 text-danger",
  warn: "border-warn/50 bg-warn/10 text-warn",
  neutral: "border-line-strong/60 bg-saddle/5 text-muted",
};

export function Pill({ tone = "neutral", children, icon }: { tone?: Tone; children: ReactNode; icon?: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-cc border px-2 py-0.5 text-xs font-semibold ${toneClass[tone]}`}>
      {icon}
      {children}
    </span>
  );
}

/** Five-point sheriff's star with ball tips: the mark of a verified wallet. */
export function SheriffStar({ size = 18, filled = true, className = "", outline = "var(--cc-saddle)" }: { size?: number; filled?: boolean; className?: string; outline?: string }) {
  const outer = Array.from({ length: 5 }, (_, i) => {
    const a = (-90 + i * 72) * (Math.PI / 180);
    return [16 + 12.5 * Math.cos(a), 16 + 12.5 * Math.sin(a)];
  });
  const inner = Array.from({ length: 5 }, (_, i) => {
    const a = (-54 + i * 72) * (Math.PI / 180);
    return [16 + 5.6 * Math.cos(a), 16 + 5.6 * Math.sin(a)];
  });
  const d = outer.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)},${p[1].toFixed(2)} L${inner[i][0].toFixed(2)},${inner[i][1].toFixed(2)}`).join(" ") + " Z";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden>
      <path d={d} fill={filled ? "var(--cc-brass)" : "none"} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" />
      {outer.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r="2.3" fill={filled ? "var(--cc-brass)" : "var(--cc-paper)"} stroke={outline} strokeWidth="1.4" />
      ))}
      {filled && <circle cx="16" cy="16" r="3.2" fill="none" stroke={outline} strokeWidth="1.2" />}
    </svg>
  );
}

export function VerifiedPill({ verified }: { verified?: boolean }) {
  if (verified === undefined) return <Pill>Checking papers…</Pill>;
  return verified ? (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-cc border border-saddle bg-brass/30 px-2 py-0.5 text-xs font-bold text-saddle">
      <SheriffStar size={15} /> Verified
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-cc border border-danger/60 bg-danger/10 px-2 py-0.5 text-xs font-bold text-danger">
      <SheriffStar size={15} filled={false} /> Unverified
    </span>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted">{label}</div>
      <div className="num mt-0.5 truncate text-[17px] font-bold text-text">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="min-w-0 text-right text-text">{children}</span>
    </div>
  );
}

export function AddressLink({ address, chars = 4 }: { address?: Address | string; chars?: number }) {
  const [copied, setCopied] = useState(false);
  if (!address) return <span>—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[13px]">
      {explorer ? (
        <a href={`${explorer}/address/${address}`} target="_blank" rel="noreferrer" className="hover:underline">
          {short(address, chars)}
        </a>
      ) : (
        <span className="text-text">{short(address, chars)}</span>
      )}
      <button
        type="button"
        aria-label="Copy address"
        className="text-muted hover:text-text"
        onClick={() => {
          navigator.clipboard.writeText(address);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </span>
  );
}

export function TxLink({ hash }: { hash?: Hash | string }) {
  if (!hash) return null;
  return explorer ? (
    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs">
      {short(hash, 6)} <ExternalLink size={12} />
    </a>
  ) : (
    <span className="font-mono text-xs text-muted">{short(hash, 6)}</span>
  );
}

export function RuleNotice({ error, title = "Turned away by the contract" }: { error: DecodedError; title?: string }) {
  return (
    <div role="alert" className="cc-fade flex gap-3 rounded-cc border-l-4 border-danger bg-danger/[0.08] p-3 text-sm">
      <Hand size={18} className="mt-0.5 shrink-0 text-danger" />
      <div className="min-w-0">
        <div className="font-semibold text-text">
          {error.rule ? `${title}: ${error.rule}` : title}
        </div>
        <div className="mt-0.5 text-muted">{error.message}</div>
        {error.name !== "Error" && error.name !== "Rejected" && <div className="mt-1 font-mono text-xs text-muted">{error.name}</div>}
      </div>
    </div>
  );
}

export function SuccessNotice({ children }: { children: ReactNode }) {
  return (
    <div className="cc-fade flex gap-3 rounded-cc border-l-4 border-sage bg-sage/10 p-3 text-sm">
      <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-sage" />
      <div className="min-w-0 text-text">{children}</div>
    </div>
  );
}

export function WarnNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-cc border-l-4 border-warn bg-warn/10 p-3 text-sm">
      <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warn" />
      <div className="min-w-0 text-muted">{children}</div>
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="animate-spin" />;
}

export function Progress({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-cc border border-saddle/60 bg-shade" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full bg-brass" style={{ width: `${v > 0 ? Math.max(v, 1) : 0}%` }} />
    </div>
  );
}

/** Nothing here yet: a tumbleweed rolls through. */
export function Empty({ children, compact }: { children: ReactNode; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center gap-2 rounded-cc border-2 border-dashed border-line-strong text-center text-sm text-muted ${compact ? "p-4" : "p-6"}`}>
      <img src={tumbleweed} alt="" width={compact ? 56 : 84} height={compact ? 51 : 77} className="cc-art" />
      <div>{children}</div>
    </div>
  );
}

/** A rubber stamp pressed onto the papers: round, double-ringed, slightly askew. */
export function PapersStamp({ label, tone = "ok", size = 116 }: { label: string; tone?: "ok" | "warn" | "bad"; size?: number }) {
  const color = tone === "ok" ? "var(--cc-sage)" : tone === "warn" ? "var(--cc-mustard)" : "var(--cc-oxblood)";
  const id = `stamp-${tone}`;
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" className="pointer-events-none -rotate-12 mix-blend-multiply" role="img" aria-label={`Stamp: ${label}`}>
      <defs>
        <path id={`${id}-top`} d="M20,60 A40,40 0 0 1 100,60" />
        <path id={`${id}-bot`} d="M16,60 A44,44 0 0 0 104,60" />
        <filter id={`${id}-wear`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2 2.1" />
          <feComposite in="SourceGraphic" operator="in" />
        </filter>
      </defs>
      <g fill="none" stroke={color} filter={`url(#${id}-wear)`} opacity="0.88">
        <circle cx="60" cy="60" r="56" strokeWidth="3.5" />
        <circle cx="60" cy="60" r="49" strokeWidth="1.5" />
        <circle cx="60" cy="60" r="27" strokeWidth="1.5" />
        <text fill={color} stroke="none" fontFamily="var(--cc-display)" fontSize="9.5" letterSpacing="0.6">
          <textPath href={`#${id}-top`} startOffset="50%" textAnchor="middle">Compliance Curve</textPath>
        </text>
        <text fill={color} stroke="none" fontFamily="var(--cc-body)" fontWeight="700" fontSize="8.5" letterSpacing="0.8">
          <textPath href={`#${id}-bot`} startOffset="50%" textAnchor="middle" dominantBaseline="hanging">Identity registry</textPath>
        </text>
        <rect x="6" y="49" width="108" height="22" fill="var(--cc-paper)" stroke={color} strokeWidth="2.5" />
        <text x="60" y="65.5" textAnchor="middle" fill={color} stroke="none" fontFamily="var(--cc-display)" fontSize="15">{label}</text>
      </g>
    </svg>
  );
}

/** A struck coin: the launch's initials stamped in woodtype. Hue varies per symbol so launches are told apart. */
export function TokenAvatar({ symbol, size = 40 }: { symbol: string; size?: number }) {
  const hue = [...symbol].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  return (
    <div
      className="grid shrink-0 place-items-center rounded-full border-2 border-saddle font-display text-saddle"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.34,
        background: `radial-gradient(circle at 35% 30%, hsl(${hue} 55% 84%), hsl(${hue} 38% 64%))`,
        boxShadow: "inset 0 0 0 3px rgba(244,230,198,0.7)",
      }}
      aria-hidden
    >
      {symbol.slice(0, 2).toUpperCase()}
    </div>
  );
}
