import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { allAccountIssues } from "../lib/whatsapp/accountHealth.server";
import { Form, Link, useFetcher, useLoaderData, useSearchParams } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { flushQueue } from "../lib/whatsapp/queue.server";
import { Badge, PageHead, type Tone, When, num } from "../components/ui";
import { GRAPH_VERSION } from "../lib/whatsapp/config.server";
import { apiVersion } from "../shopify.server";
import { planOf } from "../lib/billing/plans.server";
import { PLANS } from "../lib/billing/plans";

const DAY = 86_400_000;
const EXPORT_DAYS = 7;

/**
 * Stable / Review recommended for a pinned API version. Shopify supports each quarterly version for 12 months;
 * Meta supports each Graph API version for at least 2 years. Review when the end is close.
 */
const META_RELEASED: Record<string, string> = { "v23.0": "2025-05-29" };
function versionHealth(released: Date | null, supportMonths: number, reviewMonths: number) {
  if (!released) return { badge: "Check changelog", ends: null as string | null, ok: false };
  const ends = new Date(released);
  ends.setMonth(ends.getMonth() + supportMonths);
  const left = (ends.getTime() - Date.now()) / (30 * DAY);
  return { badge: left > reviewMonths ? "Stable" : "Review recommended", ends: ends.toISOString(), ok: left > reviewMonths };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().toLowerCase();
  const status = new URL(request.url).searchParams.get("status") ?? "";
  const planFilter = new URL(request.url).searchParams.get("plan") ?? "";
  const since = new Date(Date.now() - 7 * DAY);

  const [installed, settings, byShop, queued, oldest, sent7, failed24, banner] = await Promise.all([
    db.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"] }),
    db.shopSettings.findMany(),
    db.message.groupBy({ by: ["shop", "status"], where: { createdAt: { gte: since } }, _count: true }),
    db.message.groupBy({ by: ["priority"], where: { status: "queued" }, _count: true }),
    db.message.findFirst({ where: { status: "queued" }, orderBy: { availableAt: "asc" }, select: { availableAt: true } }),
    db.message.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: true }),
    db.message.count({ where: { status: "failed", createdAt: { gte: new Date(Date.now() - DAY) } } }),
    db.platformConfig.findUnique({ where: { key: "banner" } }),
  ]);
  const issues = await allAccountIssues();
  // Delivery rates are over messages Meta accepted (they have a wamid), including ones it reported failed later.
  const accepted = await db.message.groupBy({ by: ["shop"], where: { createdAt: { gte: since }, wamid: { not: null } }, _count: true });
  // Which shops send from each number with a problem.
  const conns = await db.wabaConnection.findMany({ where: { phoneNumberId: { in: issues.map((i) => i.phoneNumberId) } }, select: { shop: true, phoneNumberId: true } });

  const live = new Set(installed.map((i) => i.shop));
  const [profiles, jobs, tiers, exportsList, lastMsg] = await Promise.all([
    db.billingPlan.findMany(),
    db.jobLog.groupBy({ by: ["job", "ok"], where: { createdAt: { gte: new Date(Date.now() - DAY) } }, _count: true }),
    db.message.groupBy({ by: ["priority", "status"], where: { createdAt: { gte: since } }, _count: true }),
    db.dataExport.findMany({ where: { kind: "bulk_tenants" }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, createdAt: true } }),
    db.message.groupBy({ by: ["shop"], _max: { createdAt: true } }),
  ]);
  const places = (key: "country" | "city") => {
    const m = new Map<string, number>();
    for (const p of profiles) if (p[key]) m.set(p[key]!, (m.get(p[key]!) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  };
  const jobNames = [...new Set(jobs.map((j) => j.job))].sort();
  const jobCount = (j: string, ok: boolean) => jobs.find((x) => x.job === j && x.ok === ok)?._count ?? 0;
  const tierRate = [0, 1, 2, 3].map((p) => {
    const n = (st: string[]) => tiers.filter((t) => t.priority === p && st.includes(t.status)).reduce((a, t) => a + t._count, 0);
    const ok = n(["sent", "delivered", "read"]);
    const all = ok + n(["failed"]);
    return { p, rate: all ? Math.round((ok / all) * 1000) / 10 : null, all };
  });
  const planByShop = new Map(await Promise.all([...new Set([...live, ...settings.map((s) => s.shop)])].map(async (x) => [x, await planOf(x)] as const)));
  const shops = [...new Set([...live, ...settings.map((s) => s.shop)])].map((shop) => {
    const s = settings.find((x) => x.shop === shop);
    const rows = byShop.filter((r) => r.shop === shop);
    const n = (st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + r._count, 0);
    const reached = accepted.find((a) => a.shop === shop)?._count ?? 0;
    return {
      shop,
      status: !live.has(shop) ? "uninstalled" : s?.suspended ? "suspended" : "active",
      plan: planByShop.get(shop) ?? "Starter",
      installed: profiles.find((p) => p.shop === shop)?.installedAt.toISOString() ?? null,
      quality: profiles.find((p) => p.shop === shop)?.quality ?? null,
      tags: JSON.parse(s?.opsTags ?? "[]") as string[],
      lastActive: Math.max(lastMsg.find((m) => m.shop === shop)?._max.createdAt?.getTime() ?? 0, s?.updatedAt.getTime() ?? 0) || null,
      kills: [s?.killConfirm && "confirm", s?.killCart && "cart", s?.killCampaigns && "campaigns", s?.killAi && "AI", s?.killSelfService && "self-service"].filter(Boolean) as string[],
      messages7d: n(["sent", "delivered", "read", "failed"]),
      deliveryRate: reached ? Math.round((n(["delivered", "read"]) / reached) * 1000) / 10 : null,
      failed7d: n(["failed"]),
      queued: n(["queued"]),
    };
  });
  const count = (st: string[]) => sent7.filter((r) => st.includes(r.status)).reduce((a, r) => a + r._count, 0);
  const reached = accepted.reduce((a, x) => a + x._count, 0);

  return {
    role,
    banner: banner?.value ?? "",
    versions: {
      shopify: { v: String(apiVersion), ...versionHealth(/^\d{4}-\d{2}$/.test(String(apiVersion)) ? new Date(`${apiVersion}-01T00:00:00Z`) : null, 12, 4) },
      meta: { v: GRAPH_VERSION, ...versionHealth(META_RELEASED[GRAPH_VERSION] ? new Date(META_RELEASED[GRAPH_VERSION]) : null, 24, 6) },
    },
    qualityWatch: shops.filter((x) => x.status === "active" && (x.quality === "RED" || x.quality === "YELLOW")).map((x) => ({ shop: x.shop, quality: x.quality! })),
    countries: places("country"),
    cities: places("city"),
    jobs: jobNames.map((j) => ({ job: j, ok: jobCount(j, true), failed: jobCount(j, false) })),
    tierRate,
    exportsList: exportsList.map((x) => ({ id: x.id, at: x.createdAt.toISOString(), expired: Date.now() - x.createdAt.getTime() > EXPORT_DAYS * DAY })),
    accountIssues: issues.map((i) => ({
      ...i,
      who: i.phoneNumberId === process.env.WHATSAPP_PHONE_NUMBER_ID ? "Shared number (all shops without their own)" : conns.filter((c) => c.phoneNumberId === i.phoneNumberId).map((c) => c.shop).join(", ") || "Unknown shop",
    })),
    health: {
      deliveryRate: reached ? Math.round((count(["delivered", "read"]) / reached) * 1000) / 10 : null,
      sent7d: count(["sent", "delivered", "read", "failed"]),
      failed24h: failed24,
      queueDepth: queued.reduce((a, r) => a + r._count, 0),
      byTier: Object.fromEntries(queued.map((r) => [r.priority, r._count])) as Record<number, number>,
      oldestMinutes: oldest ? Math.max(0, Math.round((Date.now() - oldest.availableAt.getTime()) / 60_000)) : 0,
    },
    shops: shops.filter((s) => (!q || s.shop.includes(q) || s.tags.some((t) => t.toLowerCase().includes(q)) || s.plan.toLowerCase() === q) && (!status || s.status === status) && (!planFilter || s.plan === planFilter)).sort((a, b) => b.messages7d - a.messages7d),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "flush") {
    const r = await flushQueue();
    await audit(actor, "clear_queue_platform", null, `flushed ${r.flushed}, still waiting ${r.left}`);
    return { message: `Sent the platform queue in priority order (${r.flushed} due now). ${r.left} still waiting on dependencies or retries.` };
  }
  if (intent === "bulk_export") {
    const [settings, plans, counts] = await Promise.all([
      db.shopSettings.findMany({ select: { shop: true, suspended: true, opsTags: true, planOverride: true } }),
      db.billingPlan.findMany(),
      db.message.groupBy({ by: ["shop"], _count: true }),
    ]);
    const payload = settings.map((s) => ({ ...s, billing: plans.find((p) => p.shop === s.shop) ?? null, messages: counts.find((c) => c.shop === s.shop)?._count ?? 0 }));
    await db.dataExport.create({ data: { shop: "_platform", kind: "bulk_tenants", payload: JSON.stringify(payload) } });
    await audit(actor, "bulk_export", null, `${payload.length} shops`);
    return { message: "Export ready. Download it from Recent exports." };
  }
  if (intent === "export_delete") {
    const { count } = await db.dataExport.deleteMany({ where: { id: String(form.get("id")), kind: "bulk_tenants" } });
    if (count) await audit(actor, "export_delete", null, "bulk tenant export");
    return { message: count ? "Export deleted." : "That export was already gone." };
  }
  if (intent === "banner") {
    const value = String(form.get("banner") ?? "").trim().slice(0, 300);
    await db.platformConfig.upsert({ where: { key: "banner" }, create: { key: "banner", value }, update: { value } });
    await audit(actor, value ? "banner_on" : "banner_off", null, value);
    return { message: value ? "Banner is showing to every merchant." : "Banner removed." };
  }
  return { message: "Unknown action" };
};

const TONE: Record<string, Tone> = { active: "yes", suspended: "no", uninstalled: "" };

export default function OpsHome() {
  const { role, banner, health, shops, versions, countries, cities, jobs, tierRate, exportsList, qualityWatch, accountIssues } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const ro = role !== "full";

  return (
    <>
      <PageHead title="Shops & health" lede={ro ? "Read-only access: you can view everything but not change it." : "Every shop running the app, and the shared send queue."} />
      {accountIssues.map((i) => (
        <div key={i.phoneNumberId} className="err" style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 8, background: "var(--no-soft, #fdecec)" }}>
          <b>WhatsApp can&apos;t send from number {i.phoneNumberId}</b> ({i.who}): {i.message} Meta: “{i.meta}” (code {i.code}), since <When at={i.since} />.
          {" "}Sending from this number is held and retried every 30 minutes; the alert clears when Meta delivers a message again. Failed messages can be resent from each shop&apos;s page.
        </div>
      ))}
      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Delivery rate · 7 days</div><div className="kpi-v">{health.deliveryRate ?? "—"}{health.deliveryRate !== null && "%"}</div><div className="kpi-d">{num(health.sent7d)} messages</div></div>
        <div className="kpi"><div className="kpi-l">Queue depth</div><div className="kpi-v">{health.queueDepth}</div><div className="kpi-d">P0 {health.byTier[0] ?? 0} · P1 {health.byTier[1] ?? 0} · P2 {health.byTier[2] ?? 0} · P3 {health.byTier[3] ?? 0}</div></div>
        <div className="kpi"><div className="kpi-l">Oldest waiting</div><div className="kpi-v">{health.oldestMinutes} min</div><div className="kpi-d">since it was due</div></div>
        <div className="kpi"><div className="kpi-l">Failed · 24h</div><div className="kpi-v">{health.failed24h}</div><div className="kpi-d">see each shop for reasons</div></div>
      </div>

      {params.get("deleted") && <div className="toast-ok" style={{ marginBottom: 16 }}>All data for {params.get("deleted")} was deleted.</div>}
      <div className="card" style={{ marginBottom: 24 }}>
        <Form method="get" className="row" style={{ padding: 16, gap: 10 }}>
          <div className="t" style={{ marginInlineEnd: "auto" }}>Shops ({shops.length})</div>
          <input className="input" name="q" defaultValue={params.get("q") ?? ""} placeholder="Search shop, plan or tag" style={{ maxWidth: 240 }} aria-label="Search shops" />
          <select className="select" name="status" defaultValue={params.get("status") ?? ""} style={{ width: 160 }} aria-label="Status">
            <option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="uninstalled">Uninstalled</option>
          </select>
          <select className="select" name="plan" defaultValue={params.get("plan") ?? ""} style={{ width: 140 }} aria-label="Plan">
            <option value="">Any plan</option>{PLANS.map((p) => <option key={p}>{p}</option>)}
          </select>
          <button className="btn">Filter</button>
        </Form>
        <div style={{ overflowX: "auto" }}><table className="tbl hover">
          <thead><tr><th>Shop</th><th>Status</th><th>Plan</th><th>Installed</th><th>Last active</th><th>Quality</th><th className="r">Messages · 7d</th><th className="r">Delivered</th><th className="r">Failed</th><th className="r">Queued</th></tr></thead>
          <tbody>
            {shops.map((s) => (
              <tr key={s.shop}>
                <td><Link className="link mono" to={`/ops/shops/${encodeURIComponent(s.shop)}`}>{s.shop}</Link>{s.kills.length > 0 && <div className="small" style={{ color: "var(--no)" }}>Off: {s.kills.join(", ")}</div>}</td>
                <td><Badge k={TONE[s.status]} dot>{s.status}</Badge></td>
                <td>{s.plan}{s.tags.length > 0 && <div className="small faint">{s.tags.join(", ")}</div>}</td>
                <td className="small faint">{s.installed ? <When at={s.installed} date /> : "—"}</td>
                <td className="small faint">{s.lastActive ? <When at={s.lastActive} date /> : "—"}</td>
                <td className="small">{s.quality ?? "—"}</td>
                <td className="r num">{s.messages7d}</td>
                <td className="r num">{s.deliveryRate ?? "—"}{s.deliveryRate !== null && "%"}</td>
                <td className="r num">{s.failed7d}</td>
                <td className="r num">{s.queued}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {!shops.length && <div className="empty">No shops match.</div>}
      </div>
      <h2 className="t" style={{ margin: "8px 0 12px" }}>Platform tools</h2>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad stack" style={{ gap: 10 }}>
          <div className="t">Clear queue now</div>
          <div className="small faint">Sends every shop&apos;s waiting messages immediately, P0 → P3. A shipping update still never goes before its own order&apos;s confirmation.</div>
          <fetcher.Form method="post" onSubmit={(e) => !confirm("Send the whole platform queue now?") && e.preventDefault()}>
            <input type="hidden" name="intent" value="flush" />
            <button className="btn" disabled={ro || fetcher.state !== "idle"}>Clear queue now ({health.queueDepth})</button>
          </fetcher.Form>
        </div>
        <div className="card pad stack" style={{ gap: 10 }}>
          <div className="t">Maintenance banner</div>
          <div className="small faint">Shown at the top of the app for every merchant. Sending is not affected. Leave empty to hide it.</div>
          <fetcher.Form method="post" className="row">
            <input type="hidden" name="intent" value="banner" />
            <input className="input" name="banner" defaultValue={banner} placeholder="e.g. Meta is having delays; messages may arrive late." disabled={ro} aria-label="Banner text" />
            <button className="btn" disabled={ro || fetcher.state !== "idle"}>Save</button>
          </fetcher.Form>
        </div>
      </div>
      {fetcher.data && <div className="toast-ok">{fetcher.data.message}</div>}

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Queue success · 7 days</div></div>
          <table className="tbl"><tbody>{tierRate.map((t) => <tr key={t.p}><td>P{t.p}</td><td className="r num">{t.rate === null ? "—" : `${t.rate}%`}</td><td className="r faint">{t.all} messages</td></tr>)}</tbody></table>
        </div>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Jobs and webhooks · 24 hours</div></div>
          <table className="tbl"><thead><tr><th>Job</th><th className="r">Worked</th><th className="r">Failed</th></tr></thead>
            <tbody>{jobs.map((j) => <tr key={j.job}><td className="mono small">{j.job}</td><td className="r num">{j.ok}</td><td className="r num">{j.failed}</td></tr>)}</tbody></table>
          {!jobs.length && <div className="empty">No job records yet.</div>}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad">
          <div className="t" style={{ marginBottom: 8 }}>Installs by country</div>
          <div className="stat-list">{countries.length ? countries.map(([c, n]) => <div key={c}><span className="muted">{c}</span><b>{n}</b></div>) : <div><span className="muted">No data yet</span></div>}</div>
          <div className="t" style={{ margin: "14px 0 8px" }}>Top cities</div>
          <div className="stat-list">{cities.length ? cities.map(([c, n]) => <div key={c}><span className="muted">{c}</span><b>{n}</b></div>) : <div><span className="muted">No data yet</span></div>}</div>
        </div>
        <div className="card pad stack" style={{ gap: 10 }}>
          <div className="t">Bulk tenant export</div>
          <fetcher.Form method="post"><input type="hidden" name="intent" value="bulk_export" /><button className="btn" disabled={ro}>Export all shops</button></fetcher.Form>
          <div className="small faint">Downloads stay available for {EXPORT_DAYS} days.</div>
          <div className="stat-list">{exportsList.map((x) => (
            <div key={x.id}><span className="muted"><When at={x.at} /></span>
              <span>{x.expired ? <span className="faint">Expired</span> : <a className="link" href={`/ops/shops/_platform/export?id=${x.id}`}>Download</a>}{" · "}
                <button className="link" style={{ color: "var(--no)", background: "none", border: 0, padding: 0, cursor: "pointer" }} disabled={ro}
                  onClick={() => fetcher.submit({ intent: "export_delete", id: x.id }, { method: "post" })}>Delete</button></span></div>
          ))}</div>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">Platform API versions</div><div className="st">Pinned in code. Review both every quarter against each platform&apos;s changelog.</div></div></div>
          <table className="tbl"><tbody>
            {([["Shopify Admin API", versions.shopify], ["Meta Graph API (WhatsApp)", versions.meta]] as const).map(([name, v]) => (
              <tr key={name}><td>{name}</td><td className="mono">{v.v}</td>
                <td className="small faint">{v.ends ? <>supported to about <When at={v.ends} date /></> : ""}</td>
                <td className="r"><Badge k={v.ok ? "yes" : "hold"} dot>{v.badge}</Badge></td></tr>
            ))}
          </tbody></table>
        </div>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">WhatsApp quality watch</div><div className="st">Active shops whose number Meta rates Medium or Low.</div></div></div>
          <table className="tbl"><tbody>{qualityWatch.map((x) => (
            <tr key={x.shop}><td><Link className="link mono" to={`/ops/shops/${encodeURIComponent(x.shop)}`}>{x.shop}</Link></td>
              <td className="r"><Badge k={x.quality === "RED" ? "no" : "hold"} dot>{x.quality === "RED" ? "Low" : "Medium"}</Badge></td></tr>
          ))}</tbody></table>
          {!qualityWatch.length && <div className="empty">Every number is rated High.</div>}
        </div>
      </div>

    </>
  );
}
