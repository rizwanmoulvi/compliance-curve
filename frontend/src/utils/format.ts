import { formatUnits, type Address } from "viem";

export const short = (a?: string, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "—");

export function fmt(v: bigint | undefined, decimals = 18, maxFrac = 4): string {
  if (v === undefined) return "—";
  const s = formatUnits(v, decimals);
  const [i, f = ""] = s.split(".");
  const int = BigInt(i).toLocaleString("en-US");
  const frac = f.slice(0, maxFrac).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

/** Compact token amounts: 1.25M, 800M. */
export function compact(v: bigint | undefined, decimals = 18): string {
  if (v === undefined) return "—";
  const n = Number(formatUnits(v, decimals));
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
}

/** Prices are tiny on a meme curve; show significant digits instead of fixed decimals. */
export function price(v: bigint | undefined): string {
  if (v === undefined) return "—";
  const n = Number(formatUnits(v, 18));
  if (n === 0) return "0";
  return n < 0.0001 ? n.toExponential(3) : n.toPrecision(4);
}

export const pct = (num: bigint, den: bigint) => (den === 0n ? 0 : Number((num * 10_000n) / den) / 100);

export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export const ZERO: Address = "0x0000000000000000000000000000000000000000";

export const timeAgo = (ts: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

// Phase 3 is OpenFour "Migrated"; for Compliance Curve that means the launch settled (raise to creator, no pool).
export const PHASES = ["Created", "Trading", "Settling", "Settled", "Terminal", "Sold out"] as const;

/** Quote amounts: fixed decimals normally, significant digits when tiny (testnet raises can be dust). */
export function bnb(v: bigint | undefined, maxFrac = 4): string {
  if (v === undefined) return "—";
  if (v === 0n) return "0";
  const n = Number(formatUnits(v, 18));
  // Rounded, not truncated: a 0.000999… raise reads 0.001, not 0.0009.
  return n < 10 ** -maxFrac ? n.toPrecision(3) : n.toLocaleString("en-US", { maximumFractionDigits: maxFrac });
}
