// React versions of the building blocks in MFS-Design.html (classes come from app/styles/mfs.css).
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { NavLink } from "react-router";

const P = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11l2-8H6.2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  mega: '<path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M17 8a5 5 0 0 1 0 8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
} as const;

export function Icon({ n, s = 16 }: { n: keyof typeof P; s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[n] }} />
  );
}

export type Tone = "yes" | "no" | "hold" | "brand" | "";
export function Badge({ k = "", dot, children }: { k?: Tone; dot?: boolean; children: ReactNode }) {
  return <span className={`badge ${k}`}>{dot && <span className="d" />}{children}</span>;
}

export function PageHead(props: { eyebrow?: ReactNode; title: string; lede?: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {props.eyebrow && <div className="eyebrow">{props.eyebrow}</div>}
        <h1 className="h1">{props.title}</h1>
        {props.lede && <p className="lede">{props.lede}</p>}
      </div>
      {props.actions && <div className="actions">{props.actions}</div>}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className={`switch ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function Opt(props: { on: boolean; onClick: () => void; title: string; desc: string; recommended?: boolean }) {
  return (
    <button type="button" className={`opt ${props.on ? "on" : ""}`} onClick={props.onClick}>
      <span className="radio" />
      <span>
        <span className="opt-t">{props.title}</span> {props.recommended && <Badge k="brand">Recommended</Badge>}
        <div className="opt-d">{props.desc}</div>
      </span>
    </button>
  );
}

/** Sent · delivered · read · replied, as four little bars. */
export function Track({ s }: { s: string }) {
  return (
    <span className="track" aria-label="Sent, delivered, read, replied">
      {[...s].map((c, i) => <i key={i} className={c} />)}
    </span>
  );
}

export function Phone({ name, children }: { name: string; children: ReactNode }) {
  const initials = name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="phone">
      <div className="phone-in">
        <div className="wa-h">
          <div className="wa-av">{initials}</div>
          <div>
            <div className="wa-n">{name}</div>
            <div className="wa-s">Business account</div>
          </div>
        </div>
        <div className="wa-b">{children}</div>
      </div>
    </div>
  );
}

/** A WhatsApp bubble. `buttons` = [label, "y" | "n" | ""] like the design. */
export function Bubble(props: { children: ReactNode; time?: string; out?: boolean; buttons?: [string, string][] }) {
  return (
    <div className={`bub ${props.out ? "out" : ""}`}>
      <div style={{ whiteSpace: "pre-line" }}>{props.children}</div>
      {props.buttons?.length ? (
        <div className="wab">{props.buttons.map(([t, k]) => <div key={t} className={k}>{t}</div>)}</div>
      ) : null}
      <div className="tm">{props.time ?? "9:41 AM"}</div>
    </div>
  );
}

/** Brand color schemes from the design (CSS in app/styles/mfs.css: .scheme-<key>). */
export const SCHEMES: Record<string, { name: string; tag: string; tone: Tone; desc: string; color: string }> = {
  teal: { name: "Trust Teal", tag: "Recommended", tone: "brand", desc: "Calm and safe. The default for the moment a shopper confirms.", color: "#12755A" },
  blue: { name: "Confidence Blue", tag: "Corporate", tone: "", desc: "Reads as bank-grade trust. Cooler and more formal than teal.", color: "#2557B8" },
  amber: { name: "Growth Amber", tag: "Use with care", tone: "hold", desc: "Warm and energetic, but reads as promotional at the confirm moment.", color: "#A85A12" },
  hc: { name: "High-Contrast Accessibility", tag: "Best contrast", tone: "yes", desc: "Darker teal-green for low-vision and older shoppers.", color: "#0A5440" },
};

/** Fills {{1}}, {{2}} … with values, for previews. */
/** Fills {{n}} with sample values; a missing value stays visible as {{n}}. */
export const fill = (body: string, values: string[]) =>
  body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, i) => values[Number(i) - 1] || m);

const DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/**
 * A date or time. The server and the browser's first render both show UTC in one fixed format, so the page
 * hydrates cleanly whatever the server's locale or time zone; right after, it switches to the viewer's local time.
 */
export function When({ at, date }: { at: string | number | Date; date?: boolean }) {
  const d = new Date(at);
  const opts = date ? DATE : DATE_TIME;
  const fixed = `${d.toLocaleString("en-GB", { ...opts, timeZone: "UTC" })}${date ? "" : " UTC"}`;
  const [text, setText] = useState(fixed);
  useEffect(() => setText(d.toLocaleString(undefined, opts)), [d.getTime(), date]); // eslint-disable-line react-hooks/exhaustive-deps
  return <time dateTime={d.toISOString()} title={d.toISOString()}>{text}</time>;
}

/** Numbers with thousands separators that look the same on the server and in every browser. */
export const num = (n: number) => n.toLocaleString("en-US");

/** Tabs on an Ops shop: Overview, Plan & billing, Settings. Billing-only staff see only Plan & billing. */
export function ShopTabs({ shop, role }: { shop: string; role?: string | null }) {
  const base = `/ops/shops/${encodeURIComponent(shop)}`;
  const tabs: [string, string][] = role === "billing" ? [[`${base}/billing`, "Plan & billing"]] : [[base, "Overview"], [`${base}/billing`, "Plan & billing"], [`${base}/settings`, "Settings"]];
  return (
    <nav className="tabs" aria-label="Shop sections">
      {tabs.map(([to, label]) => <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? "on" : "")}>{label}</NavLink>)}
    </nav>
  );
}
