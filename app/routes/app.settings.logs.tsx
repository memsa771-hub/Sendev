import { Fragment, useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature } from "../whatsapp/plans.server";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatDateTime, todayIn, zonedTimeToUtc } from "../whatsapp/time";
import { resendMessages } from "../whatsapp/queue.server";
import { describeMessages, messageStatusWhere, messageTypeWhere, messagesCsv } from "../whatsapp/logs.server";
import { MESSAGE_STATUSES, MESSAGE_TYPES } from "../whatsapp/logFilters";
import { useT, useToast } from "../components/admin";
import { Mfs, WhatsAppTabs } from "../components/mfs";

// Settings → WhatsApp → Logs. Three views with a Watix-style filter bar:
// Messages (every WhatsApp message the app sent), Chats (conversation messages in and out),
// Opt-ins (the WhatsApp consent audit trail).
const VIEWS: [string, string][] = [["messages", "Messages"], ["chats", "Chats"], ["optins", "Opt-ins"]];
const EVENTS: [string, string][] = [["", "Event"], ["opt_in", "Opted in"], ["opt_out", "Opted out"]];
const SOURCES: [string, string][] = [["", "Source"], ["checkout", "Checkout checkbox"], ["whatsapp_stop", "Replied STOP"], ["shopify", "Shopify"]];
const DIRECTIONS: [string, string][] = [["", "Direction"], ["in", "Received"], ["out", "Sent"]];
const RANGES: [string, string][] = [["", "Date range"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["custom", "Custom dates"]];
const SOURCE_LABEL = Object.fromEntries(SOURCES.filter(([k]) => k));
const PAGE = 50;
const EXPORT_MAX = 5000;
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const digits = (v: string | null) => (v ?? "").replace(/\D/g, "");

/** createdAt filter for the chosen range, whole days in store time. */
function dateFilter(p: URLSearchParams, timeZone: string): Prisma.DateTimeFilter | undefined {
  const today = todayIn(timeZone);
  const r = p.get("range");
  const [from, to] =
    r === "today" ? [today, today]
      : r === "yesterday" ? [shiftDay(today, -1), shiftDay(today, -1)]
      : r === "7d" ? [shiftDay(today, -6), today]
      : r === "30d" ? [shiftDay(today, -29), today]
      : r === "month" ? [`${today.slice(0, 8)}01`, today]
      : r === "custom" ? [isDate(p.get("from")) ? p.get("from")! : null, isDate(p.get("to")) ? p.get("to")! : null]
      : [null, null];
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: zonedTimeToUtc(from, 0, 0, timeZone) } : {}),
    ...(to ? { lt: new Date(zonedTimeToUtc(to, 0, 0, timeZone).getTime() + 86_400_000) } : {}),
  };
}

function messageWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.MessageWhereInput {
  const order = digits(p.get("order"));
  const who = (p.get("receiver") ?? "").trim();
  const createdAt = dateFilter(p, timeZone);
  return {
    shop,
    ...messageTypeWhere(p.get("type")),
    ...messageStatusWhere(p.get("status")),
    ...(order ? { orderName: { contains: order } } : {}),
    ...(who ? { OR: [{ customerName: { contains: who } }, ...(digits(who) ? [{ toPhone: { contains: digits(who) } }] : [])] } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

function chatWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.ChatMessageWhereInput {
  const phone = digits(p.get("phone"));
  const dir = p.get("direction");
  const text = (p.get("text") ?? "").trim();
  const createdAt = dateFilter(p, timeZone);
  return {
    shop,
    ...(phone ? { phone: { contains: phone } } : {}),
    ...(dir === "in" || dir === "out" ? { direction: dir } : {}),
    ...(text ? { text: { contains: text } } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

function optinWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.ConsentLogWhereInput {
  const phone = digits(p.get("phone"));
  const order = digits(p.get("order"));
  const event = p.get("event");
  const source = p.get("source");
  const createdAt = dateFilter(p, timeZone);
  return {
    shop,
    ...(phone ? { phone: { contains: phone } } : {}),
    ...(order ? { orderId: { endsWith: order } } : {}),
    ...(event && EVENTS.some(([k]) => k === event) ? { event } : {}),
    ...(source && SOURCES.some(([k]) => k === source) ? { source } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const p = new URL(request.url).searchParams;
  const view = VIEWS.some(([k]) => k === p.get("view")) ? p.get("view")! : "messages";
  const page = Math.max(1, Number(p.get("page")) || 1);
  const timeZone = await getShopTimezone(shop, admin);
  const fmt = (d: Date | string | null) => (d ? formatDateTime(d, timeZone) : null);
  const base = { view, page, timeZone, canExportOptins: await hasFeature(shop, "audit") };

  if (view === "chats") {
    const where = chatWhere(shop, p, timeZone);
    const [rows, total] = await Promise.all([
      db.chatMessage.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
      db.chatMessage.count({ where }),
    ]);
    const names = await db.message.findMany({ where: { shop, toPhone: { in: [...new Set(rows.map((r) => r.phone))] }, customerName: { not: null } }, select: { toPhone: true, customerName: true }, distinct: ["toPhone"] });
    return { ...base, total, messages: [], optins: [],
      chats: rows.map((c) => ({ id: c.id, at: fmt(c.createdAt), phone: c.phone, customer: names.find((n) => n.toPhone === c.phone)?.customerName ?? null, direction: c.direction, text: c.text, author: c.direction === "in" ? "Customer" : c.author ?? "Automatic reply", status: c.status })) };
  }
  if (view === "optins") {
    const where = optinWhere(shop, p, timeZone);
    const [rows, total] = await Promise.all([
      db.consentLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
      db.consentLog.count({ where }),
    ]);
    return { ...base, total, messages: [], chats: [],
      optins: rows.map((r) => ({ id: r.id, at: fmt(r.createdAt), phone: r.phone, event: r.event, source: SOURCE_LABEL[r.source] ?? r.source, order: r.orderId?.split("/").pop() ?? "", copy: r.copyShown })) };
  }
  const where = messageWhere(shop, p, timeZone);
  const [rows, total] = await Promise.all([
    db.message.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.message.count({ where }),
  ]);
  const described = await describeMessages(shop, rows);
  return { ...base, total, chats: [], optins: [],
    messages: described.map((m) => ({ ...m, at: fmt(m.createdAt), sent: fmt(m.sentAt), delivered: fmt(m.deliveredAt), read: fmt(m.readAt), replied: fmt(m.repliedAt) })) };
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
    const rows = await db.message.findMany({ where, orderBy: { createdAt: "asc" }, take: EXPORT_MAX });
    return { ok: true, csv: messagesCsv(await describeMessages(shop, rows)), file: "whatsapp-messages.csv" };
  }
  if (b.intent === "export_chats") {
    const where = ids.length ? { shop, id: { in: ids } } : chatWhere(shop, p, timeZone);
    const rows = await db.chatMessage.findMany({ where, orderBy: { createdAt: "asc" }, take: EXPORT_MAX });
    return { ok: true, file: "whatsapp-chats.csv", csv: csvOf([["time", "direction", "phone", "text", "author", "status"], ...rows.map((c) => [c.createdAt.toISOString(), c.direction === "in" ? "received" : "sent", c.phone, c.text, c.author, c.status])]) };
  }
  if (b.intent === "export_optins") {
    if (!(await hasFeature(shop, "audit"))) return { ok: false, message: "Opt-in export is on the Standard plan" };
    const where = ids.length ? { shop, id: { in: ids } } : optinWhere(shop, p, timeZone);
    const rows = await db.consentLog.findMany({ where, orderBy: { createdAt: "asc" } });
    return { ok: true, file: "whatsapp-opt-ins.csv", csv: csvOf([["time", "phone", "customer_id", "event", "source", "channel", "source_url", "exact_copy_shown", "order_id"], ...rows.map((r) => [r.createdAt.toISOString(), r.phone, r.customerId, r.event, r.source, r.channel, r.sourceUrl, r.copyShown, r.orderId])]) };
  }
  return { ok: false, message: "Unknown action" };
};

const STATUS_PILL: Record<string, [string, string]> = {
  queued: ["wait", "Queued"], processing: ["wait", "Sending"], sent: ["ok", "Sent"], delivered: ["ok", "Delivered"],
  read: ["read", "Read"], failed: ["no", "Failed"], cancelled: ["off", "Cancelled"],
};

const EMPTY_FORM = { range: "", from: "", to: "", order: "", receiver: "", type: "", status: "", phone: "", direction: "", text: "", event: "", source: "" };

export default function Logs() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => Object.fromEntries(Object.keys(EMPTY_FORM).map((k) => [k, params.get(k) ?? ""])) as typeof EMPTY_FORM);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirmResend, setConfirmResend] = useState(false);
  const filtered = Object.keys(EMPTY_FORM).some((k) => params.get(k));
  const pages = Math.max(1, Math.ceil(d.total / PAGE));
  const set = (k: keyof typeof form) => (e: { currentTarget: { value: string } }) => setForm({ ...form, [k]: e.currentTarget.value });
  const ids = d.view === "messages" ? d.messages.map((m) => m.id) : d.view === "chats" ? d.chats.map((c) => c.id) : d.optins.map((o) => o.id);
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
  const switchView = (view: string) => { setForm(EMPTY_FORM); navigate(`?view=${view}`, { replace: true }); };
  const clear = () => { setForm(EMPTY_FORM); navigate(`?view=${d.view}`, { replace: true }); };
  const post = (intent: string, body: Record<string, unknown> = {}) =>
    f.submit({ intent, ids: [...picked], ...body } as never, { method: "post", encType: "application/json", action: `/app/settings/logs?${params}` });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  useEffect(() => { setPicked(new Set()); setOpen(null); setConfirmResend(false); }, [params]);
  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    if (f.data.csv) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data.csv], { type: "text/csv" }));
      a.download = f.data.file ?? "logs.csv";
      a.click();
    }
    if (f.data.message) toast(f.data.message, !f.data.ok);
    if (f.data.ok && !f.data.csv) { setPicked(new Set()); setConfirmResend(false); }
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const dateControls = (
    <>
      <select aria-label="Date range" value={form.range} onChange={set("range")}>{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {form.range === "custom" && (<><input type="date" aria-label="From date" value={form.from} onChange={set("from")} /><input type="date" aria-label="To date" value={form.to} onChange={set("to")} /></>)}
    </>
  );
  const exportIntent = d.view === "messages" ? "export_messages" : d.view === "chats" ? "export_chats" : "export_optins";
  const exportLabel = picked.size ? `Export ${picked.size} selected` : `Export ${filtered ? "filtered" : "all"} (CSV)`;
  const checkAll = (
    <th className="c"><input type="checkbox" aria-label="Select all on this page" checked={allPicked} disabled={!ids.length} onChange={() => setPicked(allPicked ? new Set() : new Set(ids))} /></th>
  );
  const rowNo = (i: number) => (d.page - 1) * PAGE + i + 1;

  return (
    <s-page heading={t("WhatsApp")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <WhatsAppTabs />
      <Mfs>
        <div className="seg sub" role="tablist" aria-label="Log type">
          {VIEWS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={d.view === k} className={d.view === k ? "on" : ""} onClick={() => switchView(k)}>{l}</button>)}
        </div>

        <form className="logbar" onSubmit={search}>
          {dateControls}
          {d.view === "messages" && (
            <>
              <input aria-label="Order number" placeholder="Order #" inputMode="numeric" value={form.order} onChange={set("order")} />
              <input aria-label="Receiver" placeholder="Receiver" value={form.receiver} onChange={set("receiver")} />
              <select aria-label="Type" value={form.type} onChange={set("type")}>{MESSAGE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <select aria-label="Status" value={form.status} onChange={set("status")}>{MESSAGE_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </>
          )}
          {d.view === "chats" && (
            <>
              <input aria-label="Phone number" placeholder="Phone #" inputMode="tel" value={form.phone} onChange={set("phone")} />
              <select aria-label="Direction" value={form.direction} onChange={set("direction")}>{DIRECTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <input aria-label="Text contains" placeholder="Text contains" value={form.text} onChange={set("text")} />
            </>
          )}
          {d.view === "optins" && (
            <>
              <input aria-label="Order number" placeholder="Order #" inputMode="numeric" value={form.order} onChange={set("order")} />
              <input aria-label="Phone number" placeholder="Phone #" inputMode="tel" value={form.phone} onChange={set("phone")} />
              <select aria-label="Event" value={form.event} onChange={set("event")}>{EVENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <select aria-label="Source" value={form.source} onChange={set("source")}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </>
          )}
          <button type="submit" className="go">Search</button>
          {filtered && <button type="button" className="plain" onClick={clear}>Clear</button>}
          <span className="grow" />
          {d.view === "messages" && picked.size > 0 && (
            confirmResend
              ? <><button type="button" className="go" disabled={busy} onClick={() => post("resend")}>{`Yes, resend ${picked.size}`}</button><button type="button" className="plain" onClick={() => setConfirmResend(false)}>Cancel</button></>
              : <button type="button" className="plain" onClick={() => setConfirmResend(true)}>{`Resend ${picked.size} selected`}</button>
          )}
          {d.view === "optins" && !d.canExportOptins
            ? <a className="plain" href="/app/settings/plan?need=audit">Export needs the Standard plan</a>
            : <button type="button" className="plain" disabled={busy} onClick={() => post(exportIntent)}>{exportLabel}</button>}
        </form>
        {confirmResend && <div className="small faint">Each selected message goes to the customer again, and Meta charges for it again. Messages still sending, cancelled or already answered are skipped.</div>}

        <div className="logtbl-wrap">
          {d.view === "messages" && (
            <table className="logtbl">
              <thead><tr>{checkAll}<th>#</th><th>Date</th><th>Order</th><th>Type</th><th>Sender</th><th>Receiver</th><th>Message</th><th>Response</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.messages.map((m, i) => {
                  const [tone, label] = STATUS_PILL[m.status] ?? ["off", m.status];
                  return (
                    <Fragment key={m.id}>
                      <tr className="click" onClick={() => setOpen(open === m.id ? null : m.id)}>
                        <td className="c" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select message ${rowNo(i)}`} checked={picked.has(m.id)} onChange={() => toggle(m.id)} /></td>
                        <td className="c">{rowNo(i)}</td>
                        <td className="nowrap">{m.at}</td>
                        <td className="c">{m.order ?? "—"}</td>
                        <td className="nowrap">{m.type}</td>
                        <td className="nowrap mono">{m.sender}</td>
                        <td className="nowrap"><div>{m.customer ?? "—"}</div><div className="faint mono">+{m.receiver}</div></td>
                        <td className="copy" title={m.text}>{m.text}</td>
                        <td className="copy" title={m.error ?? m.reply ?? ""}>{m.error ? <span className="err">{m.error}</span> : m.reply ?? (m.wamid ? "Accepted by Meta" : "—")}</td>
                        <td className="c"><span className={`pill ${tone}`}>{label}</span></td>
                        <td className="c" onClick={(e) => e.stopPropagation()}>
                          {m.canResend && <button type="button" className="mini" disabled={busy} onClick={() => f.submit({ intent: "resend", ids: [m.id] } as never, { method: "post", encType: "application/json", action: `/app/settings/logs?${params}` })}>Resend</button>}
                        </td>
                      </tr>
                      {open === m.id && (
                        <tr className="detail">
                          <td colSpan={11}>
                            <div className="detail-grid">
                              <div className="full"><b>Message</b><p>{m.text}</p>{m.buttons.length > 0 && <div className="btns">{m.buttons.map((b) => <span key={b}>{b}</span>)}</div>}</div>
                              <div><b>Template</b>{`${m.template} (${m.language})`}</div>
                              <div><b>Category</b>{m.category}</div>
                              <div><b>Charge</b>{m.charge}</div>
                              <div><b>24-hour window</b>{m.windowOpen ? "Open (customer wrote in the last 24 hours)" : "Closed"}</div>
                              <div><b>Queued</b>{m.at}</div>
                              <div><b>Sent</b>{m.sent ?? "—"}</div>
                              <div><b>Delivered</b>{m.delivered ?? "—"}</div>
                              <div><b>Read</b>{m.read ?? "—"}</div>
                              <div><b>Customer response</b>{m.reply ? `${m.reply}${m.replied ? ` · ${m.replied}` : ""}` : "—"}</div>
                              <div><b>Attempts</b>{m.attempts}</div>
                              <div><b>Priority</b>{["P0 order confirmation", "P1 shipping", "P2 cart", "P3 campaign"][m.priority] ?? m.priority}</div>
                              <div><b>Meta message ID</b><span className="mono">{m.wamid ?? "—"}</span></div>
                              {m.error && <div className="full"><b>Error</b><span className="err">{m.error}</span></div>}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}

          {d.view === "chats" && (
            <table className="logtbl">
              <thead><tr>{checkAll}<th>#</th><th>Date</th><th>Direction</th><th>Customer</th><th>Message</th><th>By</th><th>Status</th></tr></thead>
              <tbody>
                {d.chats.map((c, i) => (
                  <tr key={c.id}>
                    <td className="c"><input type="checkbox" aria-label={`Select chat message ${rowNo(i)}`} checked={picked.has(c.id)} onChange={() => toggle(c.id)} /></td>
                    <td className="c">{rowNo(i)}</td>
                    <td className="nowrap">{c.at}</td>
                    <td className="c"><span className={`pill ${c.direction === "in" ? "read" : "ok"}`}>{c.direction === "in" ? "Received" : "Sent"}</span></td>
                    <td className="nowrap"><div>{c.customer ?? "—"}</div><div className="faint mono">+{c.phone}</div></td>
                    <td className="copy wide" title={c.text}>{c.text}</td>
                    <td className="nowrap">{c.author}</td>
                    <td className="c">{c.direction === "out" ? (STATUS_PILL[c.status ?? ""]?.[1] ?? c.status ?? "—") : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {d.view === "optins" && (
            <table className="logtbl">
              <thead><tr>{checkAll}<th>#</th><th>Date</th><th>Phone</th><th>Event</th><th>Source</th><th>Order</th><th>Exact wording</th></tr></thead>
              <tbody>
                {d.optins.map((r, i) => (
                  <tr key={r.id}>
                    <td className="c"><input type="checkbox" aria-label={`Select log ${rowNo(i)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                    <td className="c">{rowNo(i)}</td>
                    <td className="nowrap">{r.at}</td>
                    <td className="nowrap mono">+{r.phone}</td>
                    <td className="c"><span className={`pill ${r.event === "opt_in" ? "ok" : "no"}`}>{r.event === "opt_in" ? "Opted in" : "Opted out"}</span></td>
                    <td>{r.source}</td>
                    <td className="c">{r.order ? `#${r.order}` : "—"}</td>
                    <td className="copy" title={r.copy ?? ""}>{r.copy ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!ids.length && (
            <div className="empty"><b>{filtered ? "Nothing matches these filters" : "Nothing here yet"}</b>
              {filtered ? "Try a wider date range or clear the filters." : d.view === "messages" ? "Every WhatsApp message the app sends is listed here." : d.view === "chats" ? "Messages customers send you, and the replies, are listed here." : "Each WhatsApp opt-in and opt-out is recorded here with its time and source."}
            </div>
          )}
        </div>

        <div className="pager">
          <span className="faint small">{`${d.total.toLocaleString()} ${d.view === "optins" ? "log" : "message"}${d.total === 1 ? "" : "s"} · page ${d.page} of ${pages} · times in store time (${d.timeZone})${d.view === "messages" ? " · click a row for details" : ""}`}</span>
          <span className="grow" />
          <button type="button" className="plain" disabled={d.page <= 1} onClick={() => go({ page: String(d.page - 1) })}>Previous</button>
          <button type="button" className="plain" disabled={d.page >= pages} onClick={() => go({ page: String(d.page + 1) })}>Next</button>
        </div>
      </Mfs>
    </s-page>
  );
}
