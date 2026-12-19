import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { WINDOW_MS, staffReply } from "../lib/whatsapp/inbox.server";
import { fill, openAdmin, useToast } from "../components/admin";
import { PageHead } from "../components/mfs";
import { claimSeat, sendingBlocked } from "../lib/billing/plans.server";
import { getSettings } from "../lib/core/settings.server";
import { getConnection } from "../lib/whatsapp/config.server";
import { sendMessage } from "../lib/whatsapp/cloudApi.server";
import { buildTemplateMessage } from "../lib/core/logic";
import { PRIORITY } from "../lib/whatsapp/queue.server";
import { getShopName, getShopTimezone } from "../lib/shopify/shop.server";
import { resolveTemplate } from "../lib/whatsapp/appTemplates.server";
import { TEMPLATES } from "../lib/whatsapp/templates";
import { guarded, Reconnecting, useLive } from "../components/live";
import { formatDateTime } from "../lib/core/time";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, sessionToken, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const phone = String(params.phone).replace(/\D/g, "");
  const me = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  const chat = await db.chat.findUnique({ where: { id: `${shop}:${phone}` } });
  const [thread, who, lastIn] = await Promise.all([
    db.chatMessage.findMany({ where: { shop, phone }, orderBy: { createdAt: "desc" }, take: 300 }).then((rows) => rows.reverse()), // the latest 300, oldest first
    db.message.findFirst({ where: { shop, toPhone: phone }, orderBy: { createdAt: "desc" }, select: { customerName: true, orderName: true, orderId: true } }),
    db.chatMessage.findFirst({ where: { shop, phone, direction: "in" }, orderBy: { createdAt: "desc" } }),
  ]);
  if (!thread.length) throw new Response("Conversation not found", { status: 404 });
  const timeZone = await getShopTimezone(shop, admin);
  const closesAt = lastIn ? lastIn.createdAt.getTime() + WINDOW_MS : 0;
  return {
    phone,
    name: who?.customerName ?? `+${phone}`,
    order: who?.orderName ?? null,
    orderAdminId: who?.orderId?.split("/").pop() ?? null,
    me,
    assignedTo: chat?.assignedTo ?? null,
    open: closesAt > Date.now(),
    closesAt,
    thread: thread.map((m) => ({ id: m.id, dir: m.direction, text: m.text, at: formatDateTime(m.createdAt, timeZone), author: m.author, status: m.status })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, sessionToken, admin } = await authenticate.admin(request);
  const b = (await request.json()) as { text?: string; intent?: string };
  const shop = session.shop;
  const phone = String(params.phone).replace(/\D/g, "");
  const staff = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  // Replying or assigning takes an inbox seat, up to the plan's limit.
  const seatError = await claimSeat(shop, staff);
  if (seatError) return { ok: false, message: seatError };
  if (b.intent === "assign" || b.intent === "unassign") {
    const assignedTo = b.intent === "assign" ? staff : null;
    await db.chat.upsert({ where: { id: `${shop}:${phone}` }, create: { id: `${shop}:${phone}`, shop, phone, assignedTo }, update: { assignedTo } });
    return { ok: true, message: assignedTo ? "Assigned to you" : "Unassigned" };
  }
  if (b.intent === "template") {
    const conn = await getConnection(shop);
    const m = await db.message.findFirst({ where: { shop, toPhone: phone }, orderBy: { createdAt: "desc" } });
    if (!conn) return { ok: false, message: "WhatsApp is not connected." };
    // Only to customers this store already has a conversation or order message with, and within the plan.
    if (!m && !(await db.chatMessage.findFirst({ where: { shop, phone } }))) return { ok: false, message: "No conversation with this number." };
    if ((await getSettings(shop)).suspended) return { ok: false, message: "Messaging is paused for this store." };
    const blocked = await sendingBlocked(shop);
    if (blocked) return { ok: false, message: blocked };
    const storeName = await getShopName(shop, admin);
    const params_ = [m?.customerName ?? "there", storeName, m?.orderName ?? "your recent order"];
    try {
      const t = await resolveTemplate(shop, "follow_up");
      const wamid = await sendMessage(conn, buildTemplateMessage(phone, t.name, t.language, params_, []));
      await db.chatMessage.create({ data: { shop, phone, direction: "out", text: fill(TEMPLATES.follow_up.body, params_), author: staff, wamid, status: "sent" } });
      // A template Meta charges for: shown in the Message log and counted in the plan's messages, like every other.
      await db.message.create({
        data: { shop, orderId: null, orderName: m?.orderName ?? null, type: "follow_up", priority: PRIORITY.confirmation, toPhone: phone, customerName: m?.customerName ?? null, templateName: t.name, language: t.language, params: JSON.stringify(params_), status: "sent", wamid, sentAt: new Date(), firstSentAt: new Date() },
      });
      return { ok: true, message: "Template sent" };
    } catch (e) {
      return { ok: false, message: `Meta: ${(e as Error).message}` };
    }
  }
  const text = String(b.text ?? "").trim();
  if (!text) return { ok: false, message: "Type a message first" };
  const author = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  return staffReply(session.shop, String(params.phone).replace(/\D/g, ""), text.slice(0, 4096), author);
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);


export default function Conversation() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const lost = useLive(5_000);
  const toast = useToast();
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const sending = fetcher.state !== "idle";

  const newest = d.thread[d.thread.length - 1]?.id;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [newest]);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) {
      // Assigning the chat also lands here: only a sent message empties the box.
      if (fetcher.data.message === "Sent") setText("");
      else toast(fetcher.data.message);
    }
    else toast(fetcher.data.message, true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = () => text.trim() && fetcher.submit({ text }, { method: "post", encType: "application/json" });
  const hoursLeft = Math.max(0, Math.round((d.closesAt - Date.now()) / 3_600_000));

  return (
    <s-page heading={d.name}>
      <PageHead icon="user" title={d.name} sub={<span className="mono">{`+${d.phone}`}</span>} back="/app/inbox"
        actions={<>
          {d.orderAdminId && <button type="button" className="ph-btn" onClick={openAdmin(`/orders/${d.orderAdminId}`)}>{`Order ${d.order}`}</button>}
          <button type="button" className="ph-btn" onClick={() => fetcher.submit({ intent: d.assignedTo === d.me ? "unassign" : "assign" }, { method: "post", encType: "application/json" })}>
            {d.assignedTo === d.me ? "Unassign" : "Assign to me"}
          </button>
        </>} />
      <s-link slot="breadcrumb-actions" href="/app/inbox">Inbox</s-link>

      {lost && <Reconnecting />}
      <div className="mfs">
        <section className="card wa-window">
          <div className="wa-window-h">
            <span className="small">{d.assignedTo ? `Assigned to ${d.assignedTo === d.me ? "you" : d.assignedTo}` : "Not assigned"}</span>
            <span className="small">{d.open ? `Reply window open · about ${hoursLeft} h left` : "Reply window closed"}</span>
          </div>
          <div className="wa-thread" role="log" aria-label="Conversation">
            {d.thread.map((m) => (
              <div key={m.id} className={`cv-msg ${m.dir === "out" ? "out" : "in"}`}>
                <p dir="auto">{m.text}</p>
                <span className="wa-meta">
                  {m.dir === "out" && <span className="wa-by">{m.author ?? "Automatic"}</span>}
                  {m.at}
                  {m.dir === "out" && m.status && <span className={`wa-st${m.status === "read" ? " read" : ""}`}>{m.status === "failed" ? "!" : m.status === "sent" ? "✓" : "✓✓"}</span>}
                </span>
              </div>
            ))}
            <div ref={end} />
          </div>
          {d.open ? (
            <form className="wa-compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <textarea aria-label="Message" rows={1} value={text} placeholder="Type a message" dir="auto"
                onChange={(e) => setText(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
              <button type="submit" className="wa-send" disabled={sending || !text.trim()} aria-label="Send">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" /></svg>
              </button>
            </form>
          ) : (
            <div className="wa-closed">
              <div>
                <b>The 24-hour reply window is closed</b>
                <span>WhatsApp only allows an approved template once a customer hasn&apos;t written for 24 hours. Send it to ask them to reply.</span>
              </div>
              <button type="button" className="btn primary" disabled={sending} onClick={() => fetcher.submit({ intent: "template" }, { method: "post", encType: "application/json" })}>Send follow-up template</button>
            </div>
          )}
        </section>
      </div>
    </s-page>
  );
}
