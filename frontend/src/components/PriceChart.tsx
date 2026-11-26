import { useMemo, useState } from "react";
import { formatUnits } from "viem";
import type { ActivityItem } from "../hooks/data";
import { price } from "../utils/format";

/** Last-price series from TradeExecuted events (post-trade curve price). */
export function PriceChart({ trades, current }: { trades: ActivityItem[]; current?: bigint }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = useMemo(() => {
    const series = [...trades].reverse().map((t) => ({ p: Number(formatUnits(t.args.lastPrice as bigint, 18)), isBuy: t.args.isBuy as boolean }));
    if (series.length === 0 && current !== undefined) series.push({ p: Number(formatUnits(current, 18)), isBuy: true });
    // A single point has no segment to draw: show it as a flat line across the chart.
    return series.length === 1 ? [series[0], series[0]] : series;
  }, [trades, current]);

  const W = 640;
  const H = 200;
  const pad = 10;
  if (points.length === 0) return <div className="grid h-[200px] place-items-center text-sm text-muted">No trades yet</div>;

  const ps = points.map((x) => x.p);
  const min = Math.min(...ps);
  const max = Math.max(...ps);
  const flat = max === min;
  const x = (i: number) => pad + (i * (W - 2 * pad)) / (points.length - 1);
  const y = (p: number) => (flat ? H / 2 : H - pad - ((p - min) / (max - min)) * (H - 2 * pad));
  const line = points.map((pt, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(pt.p).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`;
  const shown = points[hover ?? points.length - 1];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-xs text-muted">
        <span>
          {hover === null ? "Last price" : "Price after trade"}{" "}
          <span className="num ml-1 text-sm font-bold text-text">{price(BigInt(Math.round(shown.p * 1e18)))}</span> BNB
        </span>
        <span>{trades.length === 0 ? "Starting price" : `${trades.length} trade${trades.length === 1 ? "" : "s"}`}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[200px] w-full"
        role="img"
        aria-label="Price history"
        preserveAspectRatio="none"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          if (trades.length < 2) return;
          const r = e.currentTarget.getBoundingClientRect();
          const rel = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((rel - pad) / (W - 2 * pad)) * (points.length - 1));
          setHover(Math.max(0, Math.min(points.length - 1, i)));
        }}
      >
        <defs>
          <linearGradient id="cc-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" style={{ stopColor: "var(--cc-brass)" }} stopOpacity="0.45" />
            <stop offset="100%" style={{ stopColor: "var(--cc-brass)" }} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={0} x2={W} y1={H * g} y2={H * g} style={{ stroke: "var(--cc-rule)" }} strokeDasharray="2 6" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={area} fill="url(#cc-area)" />
        <path d={line} fill="none" style={{ stroke: "var(--cc-saddle)" }} strokeWidth={2.25} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {hover !== null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} style={{ stroke: "var(--cc-rule-strong)" }} vectorEffect="non-scaling-stroke" />
            <circle cx={x(hover)} cy={y(points[hover].p)} r={4} style={{ fill: points[hover].isBuy ? "var(--cc-sage)" : "var(--cc-oxblood)", stroke: "var(--cc-saddle)" }} strokeWidth={1.5} />
          </>
        )}
      </svg>
    </div>
  );
}
