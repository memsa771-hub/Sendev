import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature } from "../whatsapp/plans.server";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatDateTime, todayIn, zonedTimeToUtc } from "../whatsapp/time";
import { useT } from "../components/admin";
import { Mfs, WhatsAppTabs } from "../components/mfs";

// WhatsApp opt-in / opt-out log (the consent audit trail), with a Watix-style filter bar.
const EVENTS: [string, string][] = [["", "Event"], ["opt_in", "Opted in"], ["opt_out", "Opted out"]];
const SOURCES: [string, string][] = [["", "Source"], ["checkout", "Checkout checkbox"], ["whatsapp_stop", "Replied STOP"], ["shopify", "Shopify"]];
const RANGES: [string, string][] = [["", "Date range"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["custom", "Custom dates"]];
const SOURCE_LABEL = Object.fromEntries(SOURCES.filter(([k]) => k));
const PAGE = 100;
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** First and last day (inclusive, store time) for the chosen range. */
function rangeDays(p: URLSearchParams, timeZone: string): [string | null, string | null] {
  const today = todayIn(timeZone);
  switch (p.get("range")) {
    case "today": return [today, today];
    case "yesterday": return [shiftDay(today, -1), shiftDay(today, -1)];
    case "7d": return [shiftDay(today, -6), today];
    case "30d": return [shiftDay(today, -29), today];
    case "month": return [`${today.slice(0, 8)}01`, today];
    case "custom": return [isDate(p.get("from")) ? p.get("from") : null, isDate(p.get("to")) ? p.get("to") : null];
    default: return [null, null];
  }
}

/** Filters from the page address, shared by the table and the CSV export. */
function filterWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.ConsentLogWhereInput {
  const phone = (p.get("phone") ?? "").replace(/\D/g, "");
  const order = (p.get("order") ?? "").replace(/\D/g, "");
  const event = p.get("event");
  const source = p.get("source");
  const [from, to] = rangeDays(p, timeZone);
  const createdAt: Prisma.DateTimeFilter = {};
  if (from) createdAt.gte = zonedTimeToUtc(from, 0, 0, timeZone);
  if (to) createdAt.lt = new Date(zonedTimeToUtc(to, 0, 0, timeZone).getTime() + 86_400_000);
  return {
    shop,
    ...(phone ? { phone: { contains: phone } } : {}),
    ...(order ? { orderId: { endsWith: order } } : {}),
    ...(event && EVENTS.some(([k]) => k === event) ? { event } : {}),
    ...(source && SOURCES.some(([k]) => k === source) ? { source } : {}),
    ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const timeZone = await getShopTimezone(session.shop, admin);
  const where = filterWhere(session.shop, new URL(request.url).searchParams, timeZone);
  const [rows, total] = await Promise.all([
    db.consentLog.findMany({ where, orderBy: { createdAt: "desc" }, take: PAGE }),
    db.consentLog.count({ where }),
  ]);
  return {
    canExport: await hasFeature(session.shop, "audit"),
    total,
    timeZone,
    rows: rows.map((r) => ({
      id: r.id, at: formatDateTime(r.createdAt, timeZone), phone: r.phone, event: r.event,
      source: SOURCE_LABEL[r.source] ?? r.source, order: r.orderId?.split("/").pop() ?? "", copy: r.copyShown,
    })),
  };
};

const csv = (rows: (string | null | undefined)[][]) => rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  if (!(await hasFeature(session.shop, "audit"))) return { csv: null };
  const b = (await request.json().catch(() => ({}))) as { ids?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
  // Selected rows if any, else everything the filters match.
  const where = ids.length
    ? { shop: session.shop, id: { in: ids } }
    : filterWhere(session.shop, new URL(request.url).searchParams, await getShopTimezone(session.shop, admin));
  const rows = await db.consentLog.findMany({ where, orderBy: { createdAt: "asc" } });
  return {
    csv: csv([
      ["time", "phone", "customer_id", "event", "source", "channel", "source_url", "exact_copy_shown", "order_id"],
      ...rows.map((r) => [r.createdAt.toISOString(), r.phone, r.customerId, r.event, r.source, r.channel, r.sourceUrl, r.copyShown, r.orderId]),
    ]),
  };
};

export default function Logs() {
  const t = useT();
  const { rows, canExport, total, timeZone } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => ({
    range: params.get("range") ?? "", from: params.get("from") ?? "", to: params.get("to") ?? "",
    order: params.get("order") ?? "", phone: params.get("phone") ?? "", event: params.get("event") ?? "", source: params.get("source") ?? "",
  }));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const filtered = ["range", "order", "phone", "event", "source"].some((k) => params.get(k));
  const set = (k: keyof typeof form) => (e: { currentTarget: { value: string } }) => setForm({ ...form, [k]: e.currentTarget.value });

  // Filters apply when Search is pressed, as in Watix.
  const search = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) if (v && (k !== "from" && k !== "to" || form.range === "custom")) next.set(k, v);
    navigate(`?${next}`, { replace: true });
  };
  const clear = () => {
    setForm({ range: "", from: "", to: "", order: "", phone: "", event: "", source: "" });
    navigate("?", { replace: true });
  };

  useEffect(() => setPicked(new Set()), [params]);
  useEffect(() => {
    if (f.state !== "idle" || !f.data?.csv) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f.data.csv], { type: "text/csv" }));
    a.download = "whatsapp-logs.csv";
    a.click();
  }, [f.state, f.data]);

  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const exportCsv = () => f.submit({ ids: [...picked] }, { method: "post", encType: "application/json", action: `/app/settings/logs?${params}` });

  return (
    <s-page heading={t("WhatsApp")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <WhatsAppTabs />
      <Mfs>
        <form className="logbar" onSubmit={search}>
          <select aria-label="Date range" value={form.range} onChange={set("range")}>
            {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {form.range === "custom" && (
            <>
              <input type="date" aria-label="From date" value={form.from} onChange={set("from")} />
              <input type="date" aria-label="To date" value={form.to} onChange={set("to")} />
            </>
          )}
          <input aria-label="Order number" placeholder="Order #" inputMode="numeric" value={form.order} onChange={set("order")} />
          <input aria-label="Phone number" placeholder="Phone #" inputMode="tel" value={form.phone} onChange={set("phone")} />
          <select aria-label="Event" value={form.event} onChange={set("event")}>
            {EVENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select aria-label="Source" value={form.source} onChange={set("source")}>
            {SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="submit" className="go">Search</button>
          {filtered && <button type="button" className="plain" onClick={clear}>Clear</button>}
          <span className="grow" />
          {canExport
            ? <button type="button" className="plain" disabled={f.state !== "idle"} onClick={exportCsv}>{picked.size ? `Export ${picked.size} selected` : `Export ${filtered ? "filtered" : "all"} (CSV)`}</button>
            : <a className="plain" href="/app/settings/plan?need=audit">Export needs the Standard plan</a>}
        </form>

        <div className="logtbl-wrap">
          <table className="logtbl">
            <thead>
              <tr>
                <th className="c"><input type="checkbox" aria-label="Select all on this page" checked={allPicked} disabled={!rows.length}
                  onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
                <th>#</th><th>Date</th><th>Phone</th><th>Event</th><th>Source</th><th>Order</th><th>Exact wording</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="c"><input type="checkbox" aria-label={`Select log ${i + 1}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="c">{i + 1}</td>
                  <td className="nowrap">{r.at}</td>
                  <td className="nowrap">+{r.phone}</td>
                  <td className="c"><span className={`pill ${r.event === "opt_in" ? "ok" : "no"}`}>{r.event === "opt_in" ? "Opted in" : "Opted out"}</span></td>
                  <td>{r.source}</td>
                  <td className="c">{r.order ? `#${r.order}` : "—"}</td>
                  <td className="copy" title={r.copy ?? ""}>{r.copy ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty"><b>{filtered ? "No logs match these filters" : "No logs yet"}</b>{filtered ? "Try a wider date range or clear the filters." : "Each WhatsApp opt-in and opt-out is recorded here with its time and source."}</div>}
        </div>
        <div className="faint small">{`${total.toLocaleString()} log${total === 1 ? "" : "s"}${total > PAGE ? `, showing the latest ${PAGE}` : ""} · times in store time (${timeZone})`}</div>
      </Mfs>
    </s-page>
  );
}
