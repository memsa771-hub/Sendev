import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { WINDOW_MS, staffReply } from "../whatsapp/inbox.server";
import { fill, openAdmin, useToast, val } from "../components/admin";
import { claimSeat } from "../whatsapp/plans.server";
import { getConnection } from "../whatsapp/config.server";
import { sendMessage } from "../whatsapp/cloudApi.server";
import { buildTemplateMessage } from "../whatsapp/logic";
import { getShopName } from "../whatsapp/shop.server";
import { resolveTemplate } from "../whatsapp/templateVersions.server";
import { TEMPLATES } from "../whatsapp/templates";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, sessionToken } = await authenticate.admin(request);
  const shop = session.shop;
  const phone = String(params.phone).replace(/\D/g, "");
  const me = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  const chat = await db.chat.findUnique({ where: { id: `${shop}:${phone}` } });
  const [thread, who, lastIn] = await Promise.all([
    db.chatMessage.findMany({ where: { shop, phone }, orderBy: { createdAt: "asc" }, take: 300 }),
    db.message.findFirst({ where: { shop, toPhone: phone }, orderBy: { createdAt: "desc" }, select: { customerName: true, orderName: true, orderId: true } }),
    db.chatMessage.findFirst({ where: { shop, phone, direction: "in" }, orderBy: { createdAt: "desc" } }),
  ]);
  if (!thread.length) throw new Response("Conversation not found", { status: 404 });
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
    thread: thread.map((m) => ({ id: m.id, dir: m.direction, text: m.text, at: m.createdAt.toISOString(), author: m.author, status: m.status })),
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
    const storeName = await getShopName(shop, admin);
    const params_ = [m?.customerName ?? "there", storeName, m?.orderName ?? "your recent order"];
    try {
      const t = await resolveTemplate(shop, "follow_up");
      const wamid = await sendMessage(conn, buildTemplateMessage(phone, t.name, t.language, params_, []));
      await db.chatMessage.create({ data: { shop, phone, direction: "out", text: fill(TEMPLATES.follow_up.body, params_), author: staff, wamid, status: "sent" } });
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

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function Conversation() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const { revalidate } = useRevalidator();
  const toast = useToast();
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const sending = fetcher.state !== "idle";

  useEffect(() => {
    const t = setInterval(revalidate, 10_000);
    return () => clearInterval(t);
  }, [revalidate]);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [d.thread.length]);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) {
      setText("");
      if (fetcher.data.message !== "Sent") toast(fetcher.data.message);
    }
    else toast(fetcher.data.message, true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = () => text.trim() && fetcher.submit({ text }, { method: "post", encType: "application/json" });
  const hoursLeft = Math.max(0, Math.round((d.closesAt - Date.now()) / 3_600_000));

  return (
    <s-page heading={d.name}>
      <s-link slot="breadcrumb-actions" href="/app/inbox">Inbox</s-link>
      {d.orderAdminId && (
        <s-button slot="secondary-actions" onClick={openAdmin(`/orders/${d.orderAdminId}`)}>View order {d.order}</s-button>
      )}

      <s-section heading="Assignment">
        <s-stack direction="inline" justifyContent="space-between" alignItems="center">
          <s-text color="subdued">{d.assignedTo ? `Assigned to ${d.assignedTo === d.me ? "you" : d.assignedTo}` : "Not assigned"}</s-text>
          <s-button onClick={() => fetcher.submit({ intent: d.assignedTo === d.me ? "unassign" : "assign" }, { method: "post", encType: "application/json" })}>
            {d.assignedTo === d.me ? "Unassign" : "Assign to me"}
          </s-button>
        </s-stack>
      </s-section>

      <s-section heading="Conversation">
        <s-text slot="accessory" color="subdued">+{d.phone}</s-text>
        <s-box padding="base" background="subdued" borderRadius="base">
          <div style={{ maxHeight: 520, overflowY: "auto" }}>
          <s-stack gap="base">
            {d.thread.map((m) => (
              <s-stack key={m.id} alignItems={m.dir === "out" ? "end" : "start"} gap="small-300">
                <s-box padding="small-100 base" borderRadius="large" background={m.dir === "out" ? "strong" : "base"} border="base" maxInlineSize="80%">
                  <s-paragraph dir="auto">{m.text}</s-paragraph>
                </s-box>
                <s-text color="subdued">{`${m.dir === "out" ? `${m.author ?? "Automatic"} · ` : ""}${time(m.at)}${m.dir === "out" && m.status ? ` · ${m.status}` : ""}`}</s-text>
              </s-stack>
            ))}
            <div ref={end} />
          </s-stack>
          </div>
        </s-box>
      </s-section>

      <s-section heading="Reply">
        {d.open ? (
          <s-stack gap="base">
            <s-text-area label="Message" labelAccessibilityVisibility="exclusive" rows={3} value={text} placeholder="Type a reply…"
              details={`You can reply freely for about ${hoursLeft} more hour${hoursLeft === 1 ? "" : "s"}.`}
              onInput={(e) => setText(val(e))} />
            <s-stack direction="inline" justifyContent="end">
              <s-button variant="primary" loading={sending} disabled={!text.trim()} onClick={send}>Send</s-button>
            </s-stack>
          </s-stack>
        ) : (
          <s-banner tone="info" heading="The 24-hour reply window is closed">
            WhatsApp only allows approved templates once a customer hasn&apos;t written for 24 hours. Send the template to ask them to reply.
            <s-button slot="secondary-actions" loading={sending} onClick={() => fetcher.submit({ intent: "template" }, { method: "post", encType: "application/json" })}>Send follow-up template</s-button>
          </s-banner>
        )}
      </s-section>
    </s-page>
  );
}
