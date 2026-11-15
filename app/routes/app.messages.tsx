import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { RESENDABLE, resendMessages } from "../whatsapp/queue.server";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatWhen, zonedTimeToUtc } from "../whatsapp/time";
import { Empty, MessageStatus, checked, useToast, val, useT } from "../components/admin";

const PAGE = 50;
const TYPES: [string, string][] = [
  ["", "All messages"],
  ["confirm", "Confirmations & COD"],
  ["shipping", "Shipping & delivery"],
  ["cart", "Cart recovery"],
  ["campaign", "Campaigns"],
];
// Every status a message can have, plus "replied" (the customer answered).
const STATUSES: [string, string][] = [
  ["", "Any status"], ["queued", "Queued"], ["processing", "Sending"], ["sent", "Sent"], ["delivered", "Delivered"],
  ["read", "Read"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["replied", "Customer replied"],
];
const REPLY: Record<string, string> = { confirm: "Confirmed", cancel: "Cancelled", change: "Asked for a change", no_reply: "No reply" };
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

function typeWhere(t: string): Prisma.MessageWhereInput {
  if (t === "confirm") return { type: { in: ["order_confirmation", "cod_order_verification"] } };
  if (t === "shipping") return { type: { in: ["order_shipped", "order_out_for_delivery", "order_delivered", "delivery_delay"] } };
  if (t === "cart") return { type: { startsWith: "cart_" } };
  if (t === "campaign") return { type: { startsWith: "campaign:" } };
  return {};
}

function statusWhere(s: string): Prisma.MessageWhereInput {
  if (s === "replied") return { reply: { not: null } };
  return STATUSES.some(([k]) => k === s) && s ? { status: s } : {};
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const p = url.searchParams;
  const type = p.get("type") ?? "";
  const status = p.get("status") ?? "";
  const q = (p.get("q") ?? "").trim();
  const from = p.get("from");
  const to = p.get("to");
  const page = Math.max(1, Number(p.get("page")) || 1);
  const digits = q.replace(/\D/g, "");
  const timeZone = await getShopTimezone(session.shop, admin);
  const createdAt: Prisma.DateTimeFilter = {};
  if (isDate(from)) createdAt.gte = zonedTimeToUtc(from, 0, 0, timeZone);
  if (isDate(to)) createdAt.lt = new Date(zonedTimeToUtc(to, 0, 0, timeZone).getTime() + 86_400_000);
  const where: Prisma.MessageWhereInput = {
    shop: session.shop,
    ...typeWhere(type),
    ...statusWhere(status),
    ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
    ...(q ? { OR: [{ orderName: { contains: q } }, { customerName: { contains: q } }, ...(digits ? [{ toPhone: { contains: digits } }] : [])] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.message.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.message.count({ where }),
  ]);
  return {
    total, page, pages: Math.max(1, Math.ceil(total / PAGE)), filtered: Boolean(type || status || q || from || to), timeZone,
    rows: rows.map((m) => ({
      id: m.id, at: formatWhen(m.sentAt ?? m.createdAt, timeZone), order: m.orderName, customer: m.customerName, phone: m.toPhone,
      template: m.templateName, status: m.status, reply: m.reply, error: m.lastError, attempts: m.attempts,
      canResend: RESENDABLE.includes(m.status) && !m.reply,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as { ids?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
  if (!ids.length) return { ok: false, message: "Select messages to resend" };
  const r = await resendMessages(session.shop, ids);
  if (r.reason) return { ok: false, message: r.reason };
  if (!r.resent) return { ok: false, message: "Nothing to resend. Messages still sending, cancelled or already answered are skipped." };
  return { ok: true, message: `${r.resent} message${r.resent === 1 ? "" : "s"} queued again${r.skipped ? `, ${r.skipped} skipped` : ""}` };
};

export default function Messages() {
  const t = useT();
  const { rows, total, page, pages, filtered, timeZone } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const resendable = rows.filter((r) => r.canResend).map((r) => r.id);
  const allPicked = resendable.length > 0 && resendable.every((id) => picked.has(id));

  // Selection belongs to the rows on screen; a new page or filter starts fresh.
  useEffect(() => { setPicked(new Set()); setConfirming(false); }, [params]);

  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    toast(f.data.message, !f.data.ok);
    if (f.data.ok) { setPicked(new Set()); setConfirming(false); }
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (patch: Record<string, string>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k));
    if (!("page" in patch)) n.delete("page");
    navigate(`?${n}`, { replace: true });
  };
  const resend = (ids: string[]) => f.submit({ ids }, { method: "post", encType: "application/json" });
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  return (
    <s-page heading={t("Message log")}>
      <s-paragraph color="subdued">{"Every WhatsApp message the app sent or tried to send."}</s-paragraph>
      <s-link slot="breadcrumb-actions" href="/app">Home</s-link>

      {picked.size > 0 && (
        <s-banner tone={confirming ? "warning" : "info"} heading={confirming ? `Resend ${picked.size} message${picked.size === 1 ? "" : "s"}?` : `${picked.size} selected`}>
          {confirming
            ? "Each message goes to the customer again, and Meta charges for it again."
            : "Resend the selected messages to the same customers."}
          {confirming
            ? <s-button slot="secondary-actions" variant="primary" loading={f.state !== "idle"} onClick={() => resend([...picked])}>Yes, resend</s-button>
            : <s-button slot="secondary-actions" onClick={() => setConfirming(true)}>{`Resend ${picked.size} selected`}</s-button>}
          <s-button slot="secondary-actions" variant="tertiary" onClick={() => { setPicked(new Set()); setConfirming(false); }}>Clear selection</s-button>
        </s-banner>
      )}

      <s-section padding="none">
        <s-table paginate={pages > 1} hasPreviousPage={page > 1} hasNextPage={page < pages}
          onPreviousPage={() => go({ page: String(page - 1) })} onNextPage={() => go({ page: String(page + 1) })}>
          <s-stack slot="filters" gap="small">
            <s-search-field label="Search" labelAccessibilityVisibility="exclusive" placeholder="Order, customer or phone" value={q}
              onInput={(e) => setQ(val(e))} onChange={(e) => go({ q: val(e) })} />
            <s-stack direction="inline" gap="small">
              <s-select label="Type" labelAccessibilityVisibility="exclusive" value={params.get("type") ?? ""} onChange={(e) => go({ type: val(e) })}>
                {TYPES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
              </s-select>
              <s-select label="Status" labelAccessibilityVisibility="exclusive" value={params.get("status") ?? ""} onChange={(e) => go({ status: val(e) })}>
                {STATUSES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
              </s-select>
              <s-date-field label="From" labelAccessibilityVisibility="exclusive" placeholder="From date" value={params.get("from") ?? ""} onChange={(e) => go({ from: val(e) })} />
              <s-date-field label="To" labelAccessibilityVisibility="exclusive" placeholder="To date" value={params.get("to") ?? ""} onChange={(e) => go({ to: val(e) })} />
              {filtered && <s-button variant="tertiary" onClick={() => { setQ(""); navigate("?", { replace: true }); }}>Clear filters</s-button>}
            </s-stack>
          </s-stack>
          <s-table-header-row>
            <s-table-header>
              <s-checkbox label="Select all resendable messages on this page" labelAccessibilityVisibility="exclusive" checked={allPicked} disabled={!resendable.length}
                onChange={(e) => setPicked(checked(e) ? new Set(resendable) : new Set())} />
            </s-table-header>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header listSlot="secondary">Customer</s-table-header>
            <s-table-header listSlot="labeled">Message</s-table-header>
            <s-table-header listSlot="labeled">Sent</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
            <s-table-header listSlot="labeled">Reply</s-table-header>
            <s-table-header listSlot="labeled">Actions</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {rows.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>
                  <s-checkbox label={`Select ${r.order ?? r.template}`} labelAccessibilityVisibility="exclusive" checked={picked.has(r.id)} disabled={!r.canResend}
                    onChange={(e) => toggle(r.id, checked(e))} />
                </s-table-cell>
                <s-table-cell>{r.order ?? "—"}</s-table-cell>
                <s-table-cell><s-stack gap="small-300"><s-text>{r.customer ?? "—"}</s-text><s-text color="subdued">+{r.phone}</s-text></s-stack></s-table-cell>
                <s-table-cell>{r.template}</s-table-cell>
                <s-table-cell>{r.at}</s-table-cell>
                <s-table-cell>
                  <s-stack gap="small-300">
                    <MessageStatus status={r.status} />
                    {r.status === "failed" && r.error && <s-text tone="critical">{r.error}</s-text>}
                    {r.status === "queued" && r.attempts > 0 && <s-text color="subdued">{`Retry ${r.attempts}`}</s-text>}
                  </s-stack>
                </s-table-cell>
                <s-table-cell>{r.reply ? REPLY[r.reply] ?? r.reply : ""}</s-table-cell>
                <s-table-cell>
                  {r.canResend && <s-button variant="tertiary" disabled={f.state !== "idle"} onClick={() => resend([r.id])}>Resend</s-button>}
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {!rows.length && (
          <Empty heading={filtered ? "No messages match" : "No messages yet"}>
            {filtered ? "Try a different search or filter." : "Every WhatsApp message the app sends, or tries to send, is listed here."}
          </Empty>
        )}
      </s-section>
      <s-box padding="base"><s-text color="subdued">{`${total.toLocaleString()} message${total === 1 ? "" : "s"} · times in store time (${timeZone})`}</s-text></s-box>
    </s-page>
  );
}
