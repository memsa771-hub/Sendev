// Presentation pieces from MFS-Design.html (styles/embedded.css). Use inside <Mfs> on a Polaris page.
import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";

export type BadgeTone = "yes" | "no" | "hold" | "info" | "brand" | "ai" | "";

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

export const Kpis = ({ children, three }: { children: ReactNode; three?: boolean }) => (
  <section className="card"><div className={`kpis${three ? " k3" : ""}`}>{children}</div></section>
);

export function Kpi(props: { label: string; value: ReactNode; detail?: ReactNode; hero?: boolean; meter?: number }) {
  const m = props.meter;
  // Long values (money with currency) stay at the normal size so they don't wrap.
  const hero = props.hero && !(typeof props.value === "string" && props.value.length > 9);
  return (
    <div className={`kpi${hero ? " hero" : ""}`}>
      <div className="kpi-l">{props.label}</div>
      <div className="kpi-v">{props.value}</div>
      {m != null && (
        <div className={`meter${m >= 100 ? " full" : m >= 80 ? " warn" : ""}`}><span style={{ width: `${Math.min(100, Math.max(2, m))}%` }} /></div>
      )}
      {props.detail && <div className="kpi-d">{props.detail}</div>}
    </div>
  );
}

export const Badge = ({ tone = "", children }: { tone?: BadgeTone; children: ReactNode }) => (
  <span className={`badge ${tone}`}><i />{children}</span>
);

/** Four steps: sent, delivered, read, replied. Each is "y" (done), "h" (waiting), "n" (failed) or "" (not yet). */
export const Track = ({ steps }: { steps: ("y" | "h" | "n" | "")[] }) => (
  <span className="track" aria-hidden>{steps.map((s, i) => <i key={i} className={s} />)}</span>
);

export const TrackLegend = () => (
  <div className="legend"><span><i style={{ background: "var(--yes)" }} />sent · delivered · read · replied</span></div>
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

/** Tabs that switch between sibling pages (each tab is its own address). */
export function PageTabs({ tabs, label }: { tabs: [string, string][]; label: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <Mfs>
      <div className="seg" role="tablist" aria-label={label}>
        {tabs.map(([href, text]) => (
          <button key={href} type="button" role="tab" aria-selected={pathname === href} className={pathname === href ? "on" : ""} onClick={() => navigate(href)}>
            {text}
          </button>
        ))}
      </div>
    </Mfs>
  );
}

/** The WhatsApp settings tabs: connection, reminders & delivery, and logs, as one place. */
export const WHATSAPP_TABS: [string, string][] = [
  ["/app/settings/whatsapp", "Connection"],
  ["/app/settings/reminders", "Reminders & delivery"],
  ["/app/settings/logs", "Logs"],
];
export const WhatsAppTabs = () => <PageTabs tabs={WHATSAPP_TABS} label="WhatsApp settings" />;

/** Orders & COD tabs: order confirmation settings and cart recovery. */
export const ORDER_TABS: [string, string][] = [
  ["/app/cod", "Orders & COD"],
  ["/app/cod/cart", "Cart recovery"],
];
export const OrderTabs = () => <PageTabs tabs={ORDER_TABS} label="Orders & COD" />;
