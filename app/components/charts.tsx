// Minimal SVG charts for Analytics. Rules (see the data-viz guidance used to build them):
// thin 2px lines, one y-axis, recessive grid, a legend for 2+ series, hover tooltips, text in text inks.
// Colors: single-series and "this period" use the store's brand color; "previous period" is a dashed
// neutral reference line; categorical sets use the validated order in CATEGORICAL; COD outcomes use
// fixed status colors (validated together, with labels shown beside them).
import { useState, type ReactNode } from "react";

export const CATEGORICAL = ["#257de0", "#f47230", "#00b894"]; // validated: all pairs pass for up to 3 series
export const STATUS = { good: "#1FA855", info: "#027EB5", warning: "#E8A317", critical: "#EA4335" };
const PREVIOUS = "#8696A0";

const fmt = (n: number) => n.toLocaleString("en-US");

/** Rounds the axis maximum up to a clean step so gridlines land on friendly numbers. */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const raw = v / 4; // four gridline steps
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * p >= raw)! * p;
  return step * 4;
}

export type Series = { name: string; values: number[]; color?: string; previous?: boolean; area?: boolean };

/** Lines over time with a crosshair + tooltip. `labels` are the x positions (e.g. dates). */
/** `width` is the drawing width in px-like units: use ~440 for half-width cards so text stays readable. */
export function TrendChart({ labels, series, format = fmt, height = 220, width = 600, label }: { labels: string[]; series: Series[]; format?: (n: number) => string; height?: number; width?: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = width, H = height, L = 40, R = 10, T = 10, B = 26;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const x = (i: number) => L + (labels.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.max(1, Math.ceil(labels.length / 7)); // at most ~7 x labels
  const color = (s: Series) => (s.previous ? PREVIOUS : s.color ?? "var(--brand)");
  const empty = !series.some((s) => s.values.some(Boolean));

  return (
    <div className="viz">
      {series.length > 1 && <Legend items={series.map((s) => ({ name: s.name, color: color(s), dashed: s.previous }))} />}
      <div className="viz-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - L) / (W - L - R)) * (labels.length - 1));
            setHover(Math.min(labels.length - 1, Math.max(0, i)));
          }}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={t ? "grid" : "base"} />
              <text x={L - 8} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{format(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => (i % every === 0 || i === labels.length - 1) && (
            <text key={l} x={x(i)} y={H - 8} className="tick" textAnchor="middle">{l}</text>
          ))}
          {series.map((s) => {
            const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
            return (
              <g key={s.name}>
                {s.area && !s.previous && <path d={`${d} L${x(s.values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={color(s)} opacity={0.08} />}
                <path d={d} fill="none" stroke={color(s)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.previous ? "4 4" : undefined} />
                {labels.length <= 12 && !s.previous && s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={color(s)} className="dot" />)}
              </g>
            );
          })}
          {hover !== null && !empty && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cross" />
              {series.map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={color(s)} className="dot" />)}
            </g>
          )}
        </svg>
        {hover !== null && !empty && (
          <div className="viz-tip" style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > labels.length / 2 ? "calc(-100% - 12px)" : "12px"})` }}>
            <b>{labels[hover]}</b>
            {series.map((s) => <span key={s.name}><i style={{ background: color(s) }} />{s.name}<em>{format(s.values[hover] ?? 0)}</em></span>)}
          </div>
        )}
        {empty && <div className="viz-empty">No data in this period</div>}
      </div>
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean; value?: ReactNode }[] }) {
  return (
    <div className="viz-legend">
      {items.map((it) => (
        <span key={it.name}>
          <i className={it.dashed ? "dashed" : ""} style={it.dashed ? { borderColor: it.color } : { background: it.color }} />
          {it.name}{it.value !== undefined && <b>{it.value}</b>}
        </span>
      ))}
    </div>
  );
}

/** Spider chart: each axis 0-100 (higher is better). Up to 3 series; hover a corner for the values. */
export function RadarChart({ axes, series, label }: { axes: string[]; series: { name: string; values: number[]; color?: string; previous?: boolean }[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const S = 300, c = S / 2, rad = 96;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
    return [c + Math.cos(a) * rad * (v / 100), c + Math.sin(a) * rad * (v / 100)] as const;
  };
  const color = (s: { color?: string; previous?: boolean }, j: number) => (s.previous ? PREVIOUS : s.color ?? (j === 0 ? "var(--brand)" : CATEGORICAL[j]));
  return (
    <div className="viz">
      <Legend items={series.map((s, j) => ({ name: s.name, color: color(s, j), dashed: s.previous }))} />
      <div className="viz-plot radar">
        <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
          {[25, 50, 75, 100].map((g) => <polygon key={g} points={axes.map((_, i) => pt(i, g).join(",")).join(" ")} className="grid" fill="none" />)}
          {axes.map((_, i) => { const [x2, y2] = pt(i, 100); return <line key={i} x1={c} y1={c} x2={x2} y2={y2} className="grid" />; })}
          {axes.map((a, i) => {
            const [lx, ly] = pt(i, 122);
            return <text key={a} x={lx} y={ly} className={`axis${hover === i ? " on" : ""}`} textAnchor={Math.abs(lx - c) < 4 ? "middle" : lx > c ? "start" : "end"} dominantBaseline="middle">{a}</text>;
          })}
          {[...series].reverse().map((s) => {
            const j = series.indexOf(s);
            return (
              <polygon key={s.name} points={s.values.map((v, i) => pt(i, v).join(",")).join(" ")} fill={s.previous ? "none" : color(s, j)} fillOpacity={0.12}
                stroke={color(s, j)} strokeWidth={2} strokeLinejoin="round" strokeDasharray={s.previous ? "4 4" : undefined} />
            );
          })}
          {series.map((s, j) => s.values.map((v, i) => { const [px, py] = pt(i, v); return <circle key={`${j}-${i}`} cx={px} cy={py} r={hover === i ? 5 : 3.5} fill={color(s, j)} className="dot" />; }))}
          {axes.map((a, i) => { const [hx, hy] = pt(i, 100); return <circle key={`h${a}`} cx={(hx + c) / 2} cy={(hy + c) / 2} r={46} fill="transparent" onMouseEnter={() => setHover(i)} />; })}
        </svg>
        {hover !== null && (
          <div className="viz-tip radar-tip">
            <b>{axes[hover]}</b>
            {series.map((s, j) => <span key={s.name}><i style={{ background: color(s, j) }} />{s.name}<em>{s.values[hover]}</em></span>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Donut with a headline in the middle and a labelled legend (counts and shares). */
export function Donut({ parts, center, centerLabel, label }: { parts: { name: string; value: number; color: string }[]; center: string; centerLabel: string; label: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((a, p) => a + p.value, 0);
  const R = 70, r = 50, C = 90;
  let acc = 0;
  const arc = (from: number, to: number) => {
    const a0 = -Math.PI / 2 + from * 2 * Math.PI, a1 = -Math.PI / 2 + to * 2 * Math.PI;
    const large = to - from > 0.5 ? 1 : 0;
    const p = (rr: number, a: number) => `${C + rr * Math.cos(a)},${C + rr * Math.sin(a)}`;
    return `M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z`;
  };
  const shown = parts.filter((p) => p.value > 0);
  const h = shown.find((p) => p.name === hover);
  return (
    <div className="viz donut">
      <svg viewBox="0 0 180 180" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {!total && <circle cx={C} cy={C} r={(R + r) / 2} fill="none" className="track" strokeWidth={R - r} />}
        {total > 0 && shown.length === 1 && <circle cx={C} cy={C} r={(R + r) / 2} fill="none" stroke={shown[0].color} strokeWidth={R - r} />}
        {total > 0 && shown.length > 1 && shown.map((p) => {
          const from = acc / total; acc += p.value; const to = acc / total;
          return <path key={p.name} d={arc(from, to)} fill={p.color} className="seg" opacity={hover && hover !== p.name ? 0.35 : 1} onMouseEnter={() => setHover(p.name)} />;
        })}
        <text x={C} y={C - 4} textAnchor="middle" className="donut-v">{h ? `${Math.round((h.value / total) * 100)}%` : center}</text>
        <text x={C} y={C + 16} textAnchor="middle" className="donut-l">{h ? h.name : centerLabel}</text>
      </svg>
      <div className="donut-legend">
        {parts.map((p) => (
          <button key={p.name} type="button" className={hover === p.name ? "on" : ""} onMouseEnter={() => setHover(p.name)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(p.name)} onBlur={() => setHover(null)}>
            <i style={{ background: p.color }} /><span>{p.name}</span><b>{fmt(p.value)}</b><em>{total ? `${Math.round((p.value / total) * 100)}%` : "—"}</em>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Horizontal funnel: each step's bar is its share of the first step; the right shows the step-to-step rate. */
export function Funnel({ steps }: { steps: { name: string; value: number }[] }) {
  const first = steps[0]?.value || 0;
  return (
    <div className="viz funnel">
      {steps.map((s, i) => {
        const share = first ? s.value / first : 0;
        const prev = i ? steps[i - 1].value : 0;
        return (
          <div key={s.name} className="fstep" title={`${s.name}: ${fmt(s.value)}`}>
            <div className="fhead"><span>{s.name}</span><b>{fmt(s.value)}</b><em>{i ? (prev ? `${Math.round((s.value / prev) * 100)}%` : "—") : ""}</em></div>
            <div className="fbar"><span style={{ width: `${Math.max(share * 100, s.value ? 2 : 0)}%`, opacity: 1 - i * 0.18 }} /></div>
          </div>
        );
      })}
    </div>
  );
}

/** A thin rate bar for table cells (0-100). */
export const RateBar = ({ value }: { value: number }) => (
  <span className="ratebar"><span className="rb-t"><span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></span><span className="rb-v">{value}%</span></span>
);
