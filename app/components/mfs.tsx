// Presentation pieces from MFS-Design.html (styles/embedded.css). Use inside <Mfs> on a Polaris page.
import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useT } from "./admin";

export type BadgeTone = "yes" | "no" | "hold" | "info" | "brand" | "ai" | "";

/**
 * Color schemes (Settings → Color scheme), saved per store in ShopSettings.scheme. Every color in the
 * WhatsApp layout comes from these, so switching scheme recolors headers, bubbles, buttons and chips.
 * c = [brand (header bar), brand-ink (dark text/hover), brand-soft (sent bubble, active chip),
 *      accent (call-to-action, deep enough for white text, like WhatsApp's #1DAA61 buttons), accent-ink (text on accent), wall (chat wallpaper)]
 */
export const COLOR_SCHEMES: Record<string, { name: string; desc: string; c: [string, string, string, string, string, string] }> = {
  teal: { name: "WhatsApp Green", desc: "The WhatsApp look. Recommended.", c: ["#008069", "#075E54", "#D9FDD3", "#1DAA61", "#FFFFFF", "#EFEAE2"] },
  blue: { name: "Ocean Blue", desc: "Cooler and more formal.", c: ["#1F6FB0", "#15538A", "#E1EEFB", "#1C86D9", "#FFFFFF", "#E8EEF4"] },
  amber: { name: "Sunset Amber", desc: "Warm and energetic.", c: ["#B5651D", "#8A4C14", "#FBEBD6", "#C9761F", "#FFFFFF", "#F2EBE2"] },
  hc: { name: "Deep Teal", desc: "Darker, easiest to read.", c: ["#0A5440", "#063A2C", "#DDEFE7", "#16996F", "#FFFFFF", "#E6ECE8"] },
};
/** CSS variables for a scheme, applied to every MFS block. */
export const schemeCss = (key: string) => {
  const [b, ink, soft, accent, accentInk, wall] = (COLOR_SCHEMES[key] ?? COLOR_SCHEMES.teal).c;
  return `.mfs{--brand:${b};--brand-ink:${ink};--brand-soft:${soft};--accent:${accent};--accent-ink:${accentInk};--wa-wall:${wall}}`;
};

/** Small line icons (Lucide shapes), drawn in currentColor. Decorative: always aria-hidden. */
const ICONS: Record<string, string> = {
  check: "M20 6 9 17l-5-5",
  percent: "M19 5 5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Zm-3-10 2 2 4-4",
  cart: "M6 6h15l-1.5 9h-12L6 6Zm0 0L5 3H2m6 18a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm10 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  plus: "M12 5v14M5 12h14",
  message: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z",
  gauge: "M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0",
  wallet: "M3 7a2 2 0 0 1 2-2h13v4M3 7v10a2 2 0 0 0 2 2h15v-5M3 7h17v4m0 3h-4a1.5 1.5 0 0 1 0-3h4v3Z",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5Z",
  bag: "M6 7h12l1 13H5L6 7Zm3 0V6a3 3 0 0 1 6 0v1",
  megaphone: "M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1Zm12-3a5 5 0 0 1 0 8m3-11a9 9 0 0 1 0 14",
  zap: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
  spark: "M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8",
  chart: "M4 20V10m6 10V4m6 16v-7m4 7H2",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.3 7.3 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.3 7.3 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.3 7.3 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.3 7.3 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
  inbox: "M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6l2-8Z",
  file: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5Zm0 0v5h5M9 13h6m-6 4h6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0",
  card: "M3 6h18v12H3V6Zm0 4h18M7 15h3",
  phone: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm3 15h2",
  filter: "M3 5h18l-7 8v6l-4 2v-8L3 5Z",
  back: "M15 18l-6-6 6-6",
};
export const Icon = ({ name, size = 18 }: { name: keyof typeof ICONS | string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
    <path d={ICONS[name] ?? ""} />
  </svg>
);

export const Mfs = ({ children }: { children: ReactNode }) => <div className="mfs">{children}</div>;

export function Card(props: { title?: ReactNode; sub?: ReactNode; action?: ReactNode; rule?: boolean; pad?: boolean; children?: ReactNode }) {
  return (
    <section className="card">
      {(props.title || props.action) && (
        <div className={`card-h${props.rule ? " rule" : ""}`}>
          <div>
            {props.title && <h2 className="t">{props.title}</h2>}
            {props.sub && <p className="st">{props.sub}</p>}
          </div>
          {props.action}
        </div>
      )}
      {props.pad ? <div className="pad">{props.children}</div> : props.children}
    </section>
  );
}

/**
 * A settings/content card in the MFS look, used in place of Polaris <s-section>. Polaris form controls
 * (s-switch, s-select, s-text-field …) go inside as children. Pass slot="aside" for the right column of <s-page>.
 */
export function Section(props: { heading?: ReactNode; sub?: ReactNode; action?: ReactNode; slot?: "aside"; flush?: boolean; icon?: string; children?: ReactNode }) {
  return (
    <div className="mfs sec" slot={props.slot}>
      <section className="card">
        {(props.heading || props.action) && (
          <div className="card-h">
            <div className={props.icon ? "sec-head" : undefined}>
              {props.icon && <span className="sec-ic" aria-hidden><Icon name={props.icon} size={16} /></span>}
              <div>
              {props.heading && <h2 className="t">{props.heading}</h2>}
              {props.sub && <p className="st">{props.sub}</p>}
              </div>
            </div>
            {props.action}
          </div>
        )}
        {props.flush ? props.children : <div className={`sec-b${props.heading || props.action ? "" : " top"}`}>{props.children}</div>}
      </section>
    </div>
  );
}

/**
 * The WhatsApp-style header at the top of every page: a brand-colored bar with a round icon "avatar",
 * the page title, one short line, actions on the right, and optional tabs (underlined, like WhatsApp's).
 * Put actions as <Link className="ph-cta"> (bright) or className="ph-btn" (quiet).
 */
export function PageHead(props: { icon: string; title: string; sub?: ReactNode; actions?: ReactNode; tabs?: [string, string][]; tabsLabel?: string; back?: string }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const t = useT();
  const view = new URLSearchParams(search).get("view");
  const tabs = props.tabs ?? [];
  const here = view && tabs.some(([h]) => h === `${pathname}?view=${view}`) ? `${pathname}?view=${view}` : pathname;
  return (
    <div className="mfs ph-wrap">
      <header className={`ph${tabs.length ? " has-tabs" : ""}`}>
        <div className="ph-row">
          {props.back && <Link className="ph-back" to={props.back} aria-label="Back"><Icon name="back" size={20} /></Link>}
          <span className="ph-av" aria-hidden><Icon name={props.icon} size={20} /></span>
          <div className="ph-t">
            <h1>{t(props.title)}</h1>
            {props.sub && <p>{props.sub}</p>}
          </div>
          {props.actions && <div className="ph-act">{props.actions}</div>}
        </div>
        {tabs.length > 0 && (
          <div className="ph-tabs" role="tablist" aria-label={props.tabsLabel ?? props.title}>
            {tabs.map(([href, text]) => (
              <button key={href} type="button" role="tab" aria-selected={here === href} className={here === href ? "on" : ""} onClick={() => navigate(href)}>{text}</button>
            ))}
          </div>
        )}
      </header>
    </div>
  );
}

const AVATAR_COLORS = ["#25A884", "#3B82C4", "#D3804A", "#8E6CC9", "#D35D86", "#4A9C5B", "#C99A2E", "#5B7FA6"];
/** A WhatsApp-style round avatar with initials, colored from the name (same name, same color). */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const bg = AVATAR_COLORS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
  const text = name.startsWith("+") ? "#" : name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
  return <span className="wa-avatar" style={{ background: bg, width: size, height: size }} aria-hidden>{text}</span>;
}

/**
 * On/off switch in the store's colors (Polaris' s-switch can't be themed). Same props as s-switch, so
 * pages keep using `onChange={(e) => set({ x: checked(e) })}`. A real checkbox underneath (role="switch").
 */
export function Toggle(props: { label: ReactNode; details?: ReactNode; checked?: boolean; disabled?: boolean; onChange?: (e: Event) => void; labelAccessibilityVisibility?: "visible" | "exclusive" }) {
  const hidden = props.labelAccessibilityVisibility === "exclusive"; // label only for screen readers
  return (
    <label className={`mfs-toggle${props.disabled ? " off" : ""}`}>
      <input type="checkbox" role="switch" checked={!!props.checked} disabled={props.disabled}
        onChange={(e) => props.onChange?.({ currentTarget: e.currentTarget } as unknown as Event)} />
      <span className="tg-ui" aria-hidden />
      <span className={`tg-t${hidden ? " sr-only" : ""}`}><span className="tg-l">{props.label}</span>{props.details && <span className="tg-d">{props.details}</span>}</span>
    </label>
  );
}

/** Radio buttons in the store's colors (replaces s-choice-list for a single choice). */
export function RadioGroup(props: { label: ReactNode; value: string; options: { value: string; label: ReactNode; details?: ReactNode }[]; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <fieldset className="mfs-radios" disabled={props.disabled}>
      <legend>{props.label}</legend>
      {props.options.map((o) => (
        <label key={o.value} className={props.value === o.value ? "on" : ""}>
          <input type="radio" checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
          <span className="rd-ui" aria-hidden />
          <span className="tg-t"><span className="tg-l">{o.label}</span>{o.details && <span className="tg-d">{o.details}</span>}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** A label/value grid for read-only facts. */
export function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return <dl className="facts">{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export const Kpis = ({ children, three }: { children: ReactNode; three?: boolean }) => (
  <section className="card"><div className={`kpis${three ? " k3" : ""}`}>{children}</div></section>
);

export function Kpi(props: { label: string; value: ReactNode; detail?: ReactNode; hero?: boolean; meter?: number; goal?: boolean }) {
  const m = props.meter; // used-up share (turns red when full), or progress towards a goal
  // Long values (money with currency) stay at the normal size so they don't wrap.
  const hero = props.hero && !(typeof props.value === "string" && props.value.length > 9);
  return (
    <div className={`kpi${hero ? " hero" : ""}`}>
      <div className="kpi-l">{props.label}</div>
      <div className="kpi-v">{props.value}</div>
      {m != null && (
        <div className={`meter${props.goal ? "" : m >= 100 ? " full" : m >= 80 ? " warn" : ""}`}><span style={{ width: `${Math.min(100, Math.max(2, m))}%` }} /></div>
      )}
      {props.detail && <div className="kpi-d">{props.detail}</div>}
    </div>
  );
}

export const Badge = ({ tone = "", children }: { tone?: BadgeTone; children: ReactNode }) => (
  <span className={`badge ${tone}`}><i />{children}</span>
);

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

export const MoreLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link className="link" to={to}>{children} →</Link>
);

export function Bars({ rows, format = (n) => n.toLocaleString() }: { rows: { label: ReactNode; value: number }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r, i) => (
        <div className="bar-r" key={i}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</span>
          <div className="bar-t"><span style={{ width: `${(r.value / max) * 100}%` }} /></div>
          <span className="v">{format(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function StatList({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return <div className="stat-list">{rows.map(([k, v], i) => <div key={i}><span className="muted">{k}</span><b>{v}</b></div>)}</div>;
}

/** Settings → WhatsApp: the connected number and the marketing opt-in records (the sent-message log is on the Dashboard).
 *  Customer conversations are in Inbox, COD reminders in Orders & COD. */
export const WHATSAPP_TABS: [string, string][] = [
  ["/app/settings/whatsapp", "Connection"],
  ["/app/settings/logs", "Offer sign-ups"],
];
/** Orders & COD tabs: order confirmation settings and cart recovery. */
export const ORDER_TABS: [string, string][] = [
  ["/app/cod", "Orders & COD"],
  ["/app/cod/cart", "Cart recovery"],
];
