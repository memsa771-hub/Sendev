import { useEffect, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature, requiredPlan } from "../lib/billing/plans.server";
import { getShopTimezone } from "../lib/shopify/shop.server";
import { formatDateTime } from "../lib/core/time";
import { resendMessages } from "../lib/whatsapp/queue.server";
import { describeMessages, messagesCsv } from "../lib/reports/logs.server";
import { dateFilter, digits, messageWhere } from "../lib/reports/messageLog.server";
import { useT, useToast } from "../components/admin";
import { guarded } from "../components/live";
import { Mfs, PageHead, WHATSAPP_TABS } from "../components/mfs";

// Settings → WhatsApp → Marketing opt-ins: the consent audit trail, with a Watix-style filter bar.
// The sent-message log is on the Dashboard; this route's action still serves its Resend and CSV export.
// Conversations with customers are in Inbox.
const LOG_KEYS = ["range", "from", "to", "order", "receiver", "type", "status", "page"];
const EVENTS: [string, string][] = [["", "Signed up or unsubscribed"], ["opt_in", "Signed up"], ["opt_out", "Unsubscribed"]];
const SOURCES: [string, string][] = [["", "Where"], ["checkout", "Checkout checkbox"], ["whatsapp_button", "Tapped “Yes, send offers” on WhatsApp"], ["whatsapp_start", "Replied START on WhatsApp"], ["whatsapp_stop", "Replied STOP on WhatsApp"]];
const RANGES: [string, string][] = [["", "Date range"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["custom", "Custom dates"]];
const SOURCE_LABEL = Object.fromEntries(SOURCES.filter(([k]) => k));
const PAGE = 50;
const EXPORT_MAX = 5000;
function optinWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.ConsentLogWhereInput {
  const phone = digits(p.get("phone"));
  const order = digits(p.get("order"));
  const event = p.get("event");
  const source = p.get("source");
  const createdAt = dateFilter(p, timeZone);
  return {
    shop,
    ...(phone ? { phone: { contains: phone } } : {}),
    ...(order ? { orderName: { endsWith: order } } : {}),
    ...(event && EVENTS.some(([k]) => k === event) ? { event } : {}),
    ...(source && SOURCES.some(([k]) => k === source) ? { source } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin, redirect } = await authenticate.admin(request);
  const shop = session.shop;
  const p = new URL(request.url).searchParams;
  // Chats used to be a view here; conversations live in Inbox.
  if (p.get("view") === "chats") throw redirect("/app/inbox");
  // The sent-message log moved to the Dashboard; old links keep their filters.
  if (p.get("view") === "messages") {
    const keep = new URLSearchParams([...p].filter(([k]) => LOG_KEYS.includes(k)));
    throw redirect(`/app${keep.size ? `?${keep}` : ""}`);
  }
  const view = "optins";
  const page = Math.max(1, Number(p.get("page")) || 1);
  const timeZone = await getShopTimezone(shop, admin);
  const fmt = (d: Date | string | null) => (d ? formatDateTime(d, timeZone) : null);
  const base = { view, page, timeZone, canExportOptins: await hasFeature(shop, "audit"), exportPlan: await requiredPlan("audit") };

  const where = optinWhere(shop, p, timeZone);
  const [rows, total] = await Promise.all([
    db.consentLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.consentLog.count({ where }),
  ]);
  return { ...base, total,
    optins: rows.map((r) => ({ id: r.id, at: fmt(r.createdAt), phone: r.phone, event: r.event, source: SOURCE_LABEL[r.source] ?? r.source, order: r.orderName ?? (r.orderId ? "Order" : ""), copy: r.copyShown })) };
};

const csvOf = (rows: unknown[][]) => rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

type ActionResult = { ok: boolean; message?: string; csv?: string; file?: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const p = new URL(request.url).searchParams;
  const b = (await request.json().catch(() => ({}))) as { intent?: string; ids?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];

  if (b.intent === "resend") {
    if (!ids.length) return { ok: false, message: "Select messages to resend" };
    const r = await resendMessages(shop, ids);
    if (r.reason) return { ok: false, message: r.reason };
    if (!r.resent) return { ok: false, message: "Nothing to resend. Messages still sending, cancelled or already answered are skipped." };
    return { ok: true, message: `${r.resent} message${r.resent === 1 ? "" : "s"} queued again${r.skipped ? `, ${r.skipped} skipped` : ""}` };
  }

  const timeZone = await getShopTimezone(shop, admin);
  if (b.intent === "export_messages") {
    const where = ids.length ? { shop, id: { in: ids } } : messageWhere(shop, p, timeZone);
    // Newest first so a capped export keeps the recent messages; then oldest-first for the file.
    const rows = (await db.message.findMany({ where, orderBy: { createdAt: "desc" }, take: EXPORT_MAX })).reverse();
    return { ok: true, csv: messagesCsv(await describeMessages(shop, rows)), file: "whatsapp-messages.csv" };
  }
  if (b.intent === "export_optins") {
    if (!(await hasFeature(shop, "audit"))) return { ok: false, message: `Sign-up export is on the ${await requiredPlan("audit")} plan` };
    const where = ids.length ? { shop, id: { in: ids } } : optinWhere(shop, p, timeZone);
    const rows = await db.consentLog.findMany({ where, orderBy: { createdAt: "asc" } });
    return { ok: true, file: "whatsapp-offer-sign-ups.csv", csv: csvOf([["time", "phone", "customer_id", "event", "source", "channel", "source_url", "exact_copy_shown", "order", "order_id"], ...rows.map((r) => [r.createdAt.toISOString(), r.phone, r.customerId, r.event, r.source, r.channel, r.sourceUrl, r.copyShown, r.orderName, r.orderId])]) };
  }
  return { ok: false, message: "Unknown action" };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

const EMPTY_FORM = { range: "", from: "", to: "", order: "", phone: "", event: "", source: "" };

export default function Logs() {
  const t = useT();
  return (
    <s-page heading={t("WhatsApp")} inlineSize="large">
      <PageHead icon="message" title={"WhatsApp"} sub={"The number your store sends from, and who signed up for offers"} tabs={WHATSAPP_TABS} back="/app/settings" />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <Mfs>
        <OptIns />
      </Mfs>
    </s-page>
  );
}

/** Marketing opt-ins: the consent audit trail. */
function OptIns() {
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => Object.fromEntries(Object.keys(EMPTY_FORM).map((k) => [k, params.get(k) ?? ""])) as typeof EMPTY_FORM);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const filtered = Object.keys(EMPTY_FORM).some((k) => params.get(k));
  const pages = Math.max(1, Math.ceil(d.total / PAGE));
  const set = (k: keyof typeof form) => (e: { currentTarget: { value: string } }) => setForm({ ...form, [k]: e.currentTarget.value });
  const ids = d.optins.map((o) => o.id);
  const allPicked = ids.length > 0 && ids.every((id) => picked.has(id));
  const busy = f.state !== "idle";

  const go = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    navigate(`?${next}`, { replace: true });
  };
  // Filters apply when Search is pressed, as in Watix.
  const search = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const next = new URLSearchParams({ view: d.view });
    for (const [k, v] of Object.entries(form)) if (v && ((k !== "from" && k !== "to") || form.range === "custom")) next.set(k, v);
    navigate(`?${next}`, { replace: true });
  };
  const clear = () => { setForm(EMPTY_FORM); navigate(`?view=${d.view}`, { replace: true }); };
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  useEffect(() => {
    setPicked(new Set());
    setForm(Object.fromEntries(Object.keys(EMPTY_FORM).map((k) => [k, params.get(k) ?? ""])) as typeof EMPTY_FORM);
  }, [params]);
  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    if (f.data.csv) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data.csv], { type: "text/csv" }));
      a.download = f.data.file ?? "logs.csv";
      a.click();
    }
    if (f.data.message) toast(f.data.message, !f.data.ok);
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const rowNo = (i: number) => (d.page - 1) * PAGE + i + 1;

  return (
    <>
      <p className="muted" style={{ margin: "0 0 12px" }}>
        Who said yes to WhatsApp offers (cart reminders and campaigns), who unsubscribed, and when and where. Customers sign up with the checkout checkbox (Shopify Plus), by tapping “Yes, send offers” after confirming an order, or by replying START. They unsubscribe by replying STOP. Order messages don&apos;t need this opt-in. Keep these records as proof of consent.
      </p>
      <form className="logbar" onSubmit={search}>
        <select aria-label="Date range" value={form.range} onChange={set("range")}>{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {form.range === "custom" && (<><input type="date" aria-label="From date" value={form.from} onChange={set("from")} /><input type="date" aria-label="To date" value={form.to} onChange={set("to")} /></>)}
        <input aria-label="Order number" placeholder="Order #" inputMode="numeric" value={form.order} onChange={set("order")} />
        <input aria-label="Phone number" placeholder="Phone #" inputMode="tel" value={form.phone} onChange={set("phone")} />
        <select aria-label="Signed up or unsubscribed" value={form.event} onChange={set("event")}>{EVENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Source" value={form.source} onChange={set("source")}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <button type="submit" className="go">Search</button>
        {filtered && <button type="button" className="plain" onClick={clear}>Clear</button>}
        <span className="grow" />
        {!d.canExportOptins
          ? <a className="plain" href="/app/settings/plan?need=audit">{`Export needs the ${d.exportPlan} plan`}</a>
          : <button type="button" className="plain" disabled={busy} onClick={() => f.submit({ intent: "export_optins", ids: [...picked] } as never, { method: "post", encType: "application/json", action: `/app/settings/logs?${params}` })}>
              {picked.size ? `Export ${picked.size} selected` : `Export ${filtered ? "filtered" : "all"} (CSV)`}
            </button>}
      </form>

      <div className="logtbl-wrap">
        <table className="logtbl">
          <thead><tr>
            <th className="c"><input type="checkbox" aria-label="Select all on this page" checked={allPicked} disabled={!ids.length} onChange={() => setPicked(allPicked ? new Set() : new Set(ids))} /></th>
            <th>#</th><th>Date</th><th>Phone</th><th>Signed up or unsubscribed</th><th>Where</th><th>Order</th><th>Wording the customer saw</th>
          </tr></thead>
          <tbody>
            {d.optins.map((r, i) => (
              <tr key={r.id}>
                <td className="c"><input type="checkbox" aria-label={`Select log ${rowNo(i)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                <td className="c">{rowNo(i)}</td>
                <td className="nowrap">{r.at}</td>
                <td className="nowrap mono">+{r.phone}</td>
                <td className="c"><span className={`pill ${r.event === "opt_in" ? "ok" : "no"}`}>{r.event === "opt_in" ? "Signed up" : "Unsubscribed"}</span></td>
                <td>{r.source}</td>
                <td className="c">{r.order || "—"}</td>
                <td className="copy" title={r.copy ?? ""}>{r.copy ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!ids.length && (
          <div className="empty"><b>{filtered ? "Nothing matches these filters" : "Nothing here yet"}</b>
            {filtered ? "Try a wider date range or clear the filters." : "Each time a customer opts in to or out of WhatsApp marketing, it is recorded here."}
          </div>
        )}
      </div>

      <div className="pager">
        <span className="faint small">{`${d.total.toLocaleString()} record${d.total === 1 ? "" : "s"} · page ${d.page} of ${pages} · times in store time (${d.timeZone})`}</span>
        <span className="grow" />
        <button type="button" className="plain" disabled={d.page <= 1} onClick={() => go({ page: String(d.page - 1) })}>Previous</button>
        <button type="button" className="plain" disabled={d.page >= pages} onClick={() => go({ page: String(d.page + 1) })}>Next</button>
      </div>
    </>
  );
}
