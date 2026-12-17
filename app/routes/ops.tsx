// Internal Ops console (not inside Shopify admin). Sidebar layout; every page below checks access itself.
import type { LinksFunction, LoaderFunctionArgs } from "react-router";
import { NavLink, Outlet, useLoaderData, useLocation } from "react-router";
import { requireOps } from "../ops.server";
import styles from "../styles/mfs.css?url";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" },
  { rel: "stylesheet", href: styles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (new URL(request.url).pathname.startsWith("/ops/login")) return { actor: null, role: null };
  // Only reads who is signed in; each child route enforces its own permission.
  const { actor, role } = await requireOps(request, false, true);
  return { actor, role };
};

const ROLE_LABEL: Record<string, string> = { full: "Full access", readonly: "Read-only", billing: "Billing only" };

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

const NAV: { group: string; items: { to: string; label: string; icon: string; billing?: boolean; end?: boolean }[] }[] = [
  { group: "Overview", items: [{ to: "/ops", label: "Shops & health", icon: "M3 12h4l3 8 4-16 3 8h4", end: true }] },
  { group: "Money", items: [
    { to: "/ops/billing", label: "Billing", icon: "M2 7h20v10H2zM2 11h20", billing: true },
    { to: "/ops/plans", label: "Plans & pricing", icon: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01", billing: true },
    { to: "/ops/ai", label: "AI usage", icon: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", billing: true },
  ] },
  { group: "Messaging", items: [{ to: "/ops/templates", label: "Templates", icon: "M4 4h16v12H7l-3 4z" }] },
  {
    group: "Settings",
    items: [
      { to: "/ops/config", label: "Configuration", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 10h0a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
      { to: "/ops/users", label: "Admins", billing: true, icon: "M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" },
      { to: "/ops/audit", label: "Audit log", icon: "M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01" },
    ],
  },
];

export default function Ops() {
  const { pathname } = useLocation();
  const { actor, role } = useLoaderData<typeof loader>();
  if (pathname.startsWith("/ops/login") || !actor) {
    return <div className="scheme-teal" style={{ minHeight: "100vh", background: "var(--paper)" }}><main className="main"><Outlet /></main></div>;
  }

  return (
    <div className="scheme-teal" style={{ background: "var(--paper)" }}>
      <div className="admin-bar">
        <span className="store">Sendev Ops</span><span className="sep">/</span><span>Internal console</span>
        <span style={{ marginInlineStart: "auto" }} className="small">{actor} · {ROLE_LABEL[role ?? ""] ?? role}</span>
      </div>
      <div className="shell">
        <nav className="side" aria-label="Ops">
          <div className="app-id">
            <div className="app-mark"><Icon d="M20 6 9 17l-5-5" /></div>
            <div><div className="app-name">Sendev</div><div className="app-sub">Platform admin</div></div>
          </div>
          {NAV.map((g) => {
            const items = g.items.filter((i) => role !== "billing" || i.billing);
            if (!items.length) return null;
            return (
              <div key={g.group}>
                <div className="nav-group">{g.group}</div>
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => `nav${isActive || (i.to === (role === "billing" ? "/ops/billing" : "/ops") && pathname.startsWith("/ops/shops")) ? " on" : ""}`}>
                    <Icon d={i.icon} />{role === "billing" && i.to === "/ops/users" ? "My password" : i.label}
                  </NavLink>
                ))}
              </div>
            );
          })}
          <div className="side-foot" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div className="small faint">Signed in as <b style={{ color: "var(--ink)" }}>{actor}</b></div>
            <form method="post" action="/ops/logout"><button className="btn sm" type="submit" style={{ width: "100%" }}>Sign out</button></form>
          </div>
        </nav>
        <main className="main"><Outlet /></main>
      </div>
    </div>
  );
}
