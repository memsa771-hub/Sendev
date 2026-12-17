// Sent-message log on the Dashboard: WhatsApp chat-list look, quick status chips and a filter bar.
// Data comes from loadMessageLog (messageLog.server.ts); resend and export post to the
// /app/settings/logs action, which reads the same filters from the URL.
import { useEffect, useState } from "react";
import { useFetcher, useNavigate, useRevalidator, useSearchParams } from "react-router";
import type { MessageLogData } from "../lib/reports/messageLog.server";
import { MESSAGE_TYPES } from "../lib/reports/logFilters";
import { useToast } from "./admin";
import { Avatar, Badge, Icon, type BadgeTone } from "./mfs";

const RANGES: [string, string][] = [["", "Any date"], ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["custom", "Custom dates"]];
// Quick status chips, as in the design's message log.
const CHIPS: [string, string][] = [
  ["", "All"], ["sent", "Sent"], ["delivered", "Delivered"], ["read", "Read"], ["replied", "Replied"],
  ["confirmed", "Confirmed"], ["order_cancelled", "Cancelled"], ["agent", "Talk to agent"],
  ["failed", "Failed"], ["queued", "Queued"], ["cancelled", "Not sent"],
];
const STATUS: Record<string, [BadgeTone, string]> = {
  queued: ["hold", "Queued"], processing: ["hold", "Sending"], sent: ["", "Sent"], delivered: ["brand", "Delivered"],
  read: ["yes", "Read"], failed: ["no", "Failed"], cancelled: ["", "Not sent"],
};
const PRIORITY = ["Order confirmation", "Shipping", "Cart", "Campaign"];
const EMPTY = { range: "", from: "", to: "", order: "", receiver: "", type: "", status: "" };
type Form = typeof EMPTY;
const KEYS = [...Object.keys(EMPTY), "page"];

/** WhatsApp delivery ticks: clock (waiting), ✓ sent, ✓✓ delivered, blue ✓✓ read, ! failed. */
function Ticks({ status }: { status: string }) {
  if (status === "failed") return <span className="tick fail" aria-label="Failed">!</span>;
  if (status === "queued" || status === "processing") {
    return <svg className="tick wait" viewBox="0 0 16 16" width="14" height="14" aria-label="Waiting"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M8 5v3.2l2 1.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
  }
  if (status === "cancelled") return null;
  const double = status === "delivered" || status === "read";
  return (
    <svg className={`tick${status === "read" ? " read" : ""}`} viewBox="0 0 18 12" width="17" height="12" aria-label={status === "read" ? "Read" : double ? "Delivered" : "Sent"}>
      <path d="M1.5 6.5 4.5 9.5 10.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      {double && <path d="M7.5 9.5 8 10 14.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/** Reply pill color by meaning: confirmed green, cancelled red, agent blue, no reply grey. */
const replyTone = (r: string) => (/no reply/i.test(r) ? "mute" : /cancel/i.test(r) ? "no" : /agent|not happy/i.test(r) ? "info" : "yes");


/** "Nov 25, 2026, 2:00 PM" → "Nov 25, 2:00 PM" (the full date stays in the tooltip). */
const shortTime = (at: string | null) => (at ? at.replace(/,? \d{4}/, "") : "—");

type ActionResult = { ok: boolean; message?: string; csv?: string; file?: string };

export function MessageLog({ data: d, title = "Message log" }: { data: MessageLogData; title?: string }) {
  const f = useFetcher<ActionResult>();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromUrl = () => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, params.get(k) ?? ""])) as Form;
  const [form, setForm] = useState<Form>(fromUrl);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirmResend, setConfirmResend] = useState(false);
  const [askResend, setAskResend] = useState<string | null>(null); // one message's Resend, waiting for a yes

  const filtered = Object.keys(EMPTY).some((k) => params.get(k));
  const pages = Math.max(1, Math.ceil(d.total / d.pageSize));
  const ids = d.messages.map((m) => m.id);
  const allPicked = ids.length > 0 && ids.every((id) => picked.has(id));
  const busy = f.state !== "idle";
  const logQuery = new URLSearchParams([...params].filter(([k]) => KEYS.includes(k)));

  // Keeps the page's own params (dashboard days, settings view) and replaces the log's.
  const go = (patch: Partial<Record<string, string>>, reset = false) => {
    const next = new URLSearchParams([...params].filter(([k]) => !reset || !KEYS.includes(k)));
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    navigate(`?${next}`, { replace: true, preventScrollReset: true });
  };
  const search = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    go(Object.fromEntries(Object.entries(form).filter(([k]) => (k !== "from" && k !== "to") || form.range === "custom")), true);
  };
  const set = (k: keyof Form) => (e: { currentTarget: { value: string } }) => setForm({ ...form, [k]: e.currentTarget.value });
  const post = (intent: string, chosen = [...picked]) =>
    f.submit({ intent, ids: chosen } as never, { method: "post", encType: "application/json", action: `/app/settings/logs?${logQuery}` });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  useEffect(() => { setPicked(new Set()); setOpen(null); setConfirmResend(false); setForm(fromUrl()); }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    if (f.data.csv) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data.csv], { type: "text/csv" }));
      a.download = f.data.file ?? "whatsapp-messages.csv";
      a.click();
    }
    if (f.data.message) toast(f.data.message, !f.data.ok);
    if (f.data.ok && !f.data.csv) { setPicked(new Set()); setConfirmResend(false); setAskResend(null); }
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = params.get("status") ?? "";
  const first = (d.page - 1) * d.pageSize + 1;
  const refresh = useRevalidator();

  return (
    <section className="card mlog">
      <div className="card-h">
        <div className="mlog-head">
          <span className="mlog-ic"><Icon name="message" size={17} /></span>
          <div>
            <h2 className="t">{title}</h2>
            <p className="st">Every WhatsApp message the app sent, whether it arrived and was read, and which button the customer tapped.</p>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" disabled={refresh.state !== "idle"} onClick={() => refresh.revalidate()}>
          {refresh.state !== "idle" ? "Refreshing…" : "Refresh"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => post("export_messages")}>
          {picked.size ? `Export ${picked.size} selected` : `Export ${filtered ? "filtered" : "all"} (CSV)`}
        </button>
        </div>
      </div>

      <div className="mlog-chips" role="tablist" aria-label="Status">
        {CHIPS.map(([v, l]) => (
          <button key={l} type="button" role="tab" aria-selected={status === v} className={`chip${status === v ? " on" : ""}`}
            onClick={() => go({ status: v, page: "" })}>{l}</button>
        ))}
      </div>

      <form className="mlog-bar" onSubmit={search}>
        <select aria-label="Date range" value={form.range} onChange={set("range")}>{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {form.range === "custom" && (
          <>
            <input type="date" aria-label="From date" value={form.from} onChange={set("from")} />
            <input type="date" aria-label="To date" value={form.to} onChange={set("to")} />
          </>
        )}
        <label className="wa-search">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input aria-label="Customer name or phone" placeholder="Search customer name or phone" value={form.receiver} onChange={set("receiver")} />
        </label>
        <input aria-label="Order number" placeholder="Order #" inputMode="numeric" value={form.order} onChange={set("order")} />
        <select aria-label="Type" value={form.type} onChange={set("type")}>{MESSAGE_TYPES.map(([v, l]) => <option key={v} value={v}>{v ? l : "All types"}</option>)}</select>
        <button type="submit" className="btn primary">Search</button>
        {filtered && <button type="button" className="btn ghost" onClick={() => { setForm(EMPTY); go({}, true); }}>Clear</button>}
      </form>

      {picked.size > 0 && (
        <div className="mlog-sel">
          <span><b>{picked.size}</b> selected</span>
          {confirmResend ? (
            <>
              <span className="faint small">Each goes to the customer again and Meta charges again. Answered or cancelled messages are skipped.</span>
              <button type="button" className="btn primary sm" disabled={busy} onClick={() => post("resend")}>{`Yes, resend ${picked.size}`}</button>
              <button type="button" className="btn ghost sm" onClick={() => setConfirmResend(false)}>Cancel</button>
            </>
          ) : <button type="button" className="btn dark sm" onClick={() => setConfirmResend(true)}>Resend</button>}
          <button type="button" className="link" onClick={() => setPicked(new Set())}>Clear selection</button>
        </div>
      )}

      <div className="wa-list-head">
        <label className="wa-cb"><input type="checkbox" aria-label="Select all on this page" checked={allPicked} disabled={!ids.length} onChange={() => setPicked(allPicked ? new Set() : new Set(ids))} /></label>
        <span>{allPicked ? "All on this page selected" : "Select all"}</span>
      </div>
      <ul className="wa-list">
        {d.messages.map((m) => {
          const [tone, label] = STATUS[m.status] ?? ["", m.status];
          const isOpen = open === m.id;
          const who = m.customer ?? `+${m.receiver}`;
          return (
            <li key={m.id} className={`wa-item${isOpen ? " open" : ""}${picked.has(m.id) ? " picked" : ""}`}>
              <div className="wa-row">
                <label className="wa-cb"><input type="checkbox" aria-label={`Select message to ${who}`} checked={picked.has(m.id)} onChange={() => toggle(m.id)} /></label>
                <button type="button" className="wa-open" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : m.id)}>
                  <Avatar name={who} />
                  <span className="wa-main">
                    <span className="wa-top">
                      <b className="wa-who-n">{who}</b>
                      {m.order && <span className="wa-ord mono">{m.order}</span>}
                      <span className="wa-type">{m.type}</span>
                    </span>
                    <span className="wa-prev"><Ticks status={m.status} /><span className="wa-txt">{m.error ?? m.text}</span></span>
                  </span>
                  <span className="wa-side">
                    <span className="wa-time" title={m.at ?? ""}>{shortTime(m.at)}</span>
                    {m.reply ? <span className={`wa-reply ${replyTone(m.reply)}`}>{m.reply}</span> : <Badge tone={tone}>{label}</Badge>}
                  </span>
                </button>
                <span className="wa-act">
                  {m.canResend && (askResend === m.id ? (
                    <>
                      <button type="button" className="btn primary sm" disabled={busy} title="The customer gets it again and Meta charges again" onClick={() => post("resend", [m.id])}>Send again</button>
                      <button type="button" className="btn ghost sm" onClick={() => setAskResend(null)}>Cancel</button>
                    </>
                  ) : <button type="button" className="btn dark sm" disabled={busy} onClick={() => setAskResend(m.id)}>Resend</button>)}
                </span>
              </div>
              {isOpen && (
                <div className="wa-detail">
                  <div className="wa-chat">
                    <div className="mlog-bubble">
                      <p>{m.text}</p>
                      <span className="bt">{shortTime(m.sent ?? m.at)} <Ticks status={m.status} /></span>
                      {m.buttons.length > 0 && <div className="btns">{m.buttons.map((b) => <span key={b}>{b}</span>)}</div>}
                    </div>
                    {m.reply && <div className="mlog-bubble me"><p>{m.reply}</p><span className="bt">{shortTime(m.replied)}</span></div>}
                  </div>
                  <dl className="mlog-facts">
                    <div><dt>Customer</dt><dd>{who} · <span className="mono">+{m.receiver}</span></dd></div>
                    <div><dt>Template</dt><dd className="mono">{`${m.template} (${m.language})`}</dd></div>
                    <div><dt>Category</dt><dd>{m.category}</dd></div>
                    <div><dt>Charge</dt><dd>{m.charge}</dd></div>
                    <div><dt>24-hour window</dt><dd>{m.windowOpen ? "Open" : "Closed"}</dd></div>
                    <div><dt>From</dt><dd className="mono">{m.sender}</dd></div>
                    <div><dt>Sent</dt><dd>{m.sent ?? "—"}</dd></div>
                    <div><dt>Delivered</dt><dd>{m.delivered ?? "—"}</dd></div>
                    <div><dt>Read</dt><dd>{m.read ?? "—"}</dd></div>
                    <div><dt>Attempts</dt><dd>{m.attempts}</dd></div>
                    <div><dt>Priority</dt><dd>{PRIORITY[m.priority] ?? m.priority}</dd></div>
                    <div><dt>Meta message ID</dt><dd className="mono">{m.wamid ?? "—"}</dd></div>
                    {m.error && <div className="full"><dt>Error</dt><dd className="err">{m.error}</dd></div>}
                  </dl>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!ids.length && (
        <div className="empty">
          <b>{filtered ? "Nothing matches these filters" : "No messages yet"}</b>
          {filtered ? "Try a wider date range or clear the filters." : "Every WhatsApp message the app sends will be listed here."}
        </div>
      )}

      <div className="mlog-foot">
        <span className="faint small">
          {d.total ? `${first.toLocaleString()}–${Math.min(d.total, d.page * d.pageSize).toLocaleString()} of ${d.total.toLocaleString()}` : "0 messages"}
          {` · store time (${d.timeZone}) · click a row for details`}
        </span>
        <span className="grow" />
        <button type="button" className="btn sm" disabled={d.page <= 1} onClick={() => go({ page: String(d.page - 1) })}>Previous</button>
        <span className="small faint num">{`${d.page} / ${pages}`}</span>
        <button type="button" className="btn sm" disabled={d.page >= pages} onClick={() => go({ page: String(d.page + 1) })}>Next</button>
      </div>
    </section>
  );
}
