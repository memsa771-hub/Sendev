import { useState } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useSearchParams } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { Empty, MessageStatus, val, useT } from "../components/admin";

const PAGE = 50;
const TYPES: [string, string][] = [
  ["", "All messages"],
  ["confirm", "Confirmations & COD"],
  ["shipping", "Shipping & delivery"],
  ["cart", "Cart recovery"],
  ["campaign", "Campaigns"],
];
const STATUSES: [string, string][] = [["", "Any status"], ["queued", "Queued"], ["sent", "Sent"], ["delivered", "Delivered"], ["read", "Read"], ["failed", "Failed"], ["cancelled", "Cancelled"]];
const REPLY: Record<string, string> = { confirm: "Confirmed", cancel: "Cancelled", change: "Asked for a change", no_reply: "No reply" };

function typeWhere(t: string) {
  if (t === "confirm") return { type: { in: ["order_confirmation", "cod_order_verification"] } };
  if (t === "shipping") return { type: { in: ["order_shipped", "order_delivered"] } };
  if (t === "cart") return { type: { startsWith: "cart_" } };
  if (t === "campaign") return { type: { startsWith: "campaign:" } };
  return {};
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "";
  const status = url.searchParams.get("status") ?? "";
  const q = (url.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const digits = q.replace(/\D/g, "");
  const where = {
    shop: session.shop,
    ...typeWhere(type),
    ...(status ? { status: status === "sent" ? { in: ["sent", "processing"] } : status } : {}),
    ...(q ? { OR: [{ orderName: { contains: q } }, { customerName: { contains: q } }, ...(digits ? [{ toPhone: { contains: digits } }] : [])] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.message.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.message.count({ where }),
  ]);
  return {
    total, page, pages: Math.max(1, Math.ceil(total / PAGE)), filtered: Boolean(type || status || q),
    rows: rows.map((m) => ({
      id: m.id, at: m.createdAt.toISOString(), order: m.orderName, customer: m.customerName, phone: m.toPhone,
      template: m.templateName, status: m.status, reply: m.reply, error: m.lastError, attempts: m.attempts,
    })),
  };
};

export default function Messages() {
  const t = useT();
  const { rows, total, page, pages, filtered } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [q, setQ] = useState(params.get("q") ?? "");
  const go = (patch: Record<string, string>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k));
    if (!("page" in patch)) n.delete("page");
    navigate(`?${n}`, { replace: true });
  };

  return (
    <s-page heading={t("Message log")}>
      <s-paragraph color="subdued">{"Every WhatsApp message the app sent or tried to send."}</s-paragraph>
      <s-link slot="breadcrumb-actions" href="/app">Home</s-link>
      <s-section padding="none">
        <s-table paginate={pages > 1} hasPreviousPage={page > 1} hasNextPage={page < pages}
          onPreviousPage={() => go({ page: String(page - 1) })} onNextPage={() => go({ page: String(page + 1) })}>
          <s-stack slot="filters" direction="inline" gap="small">
            <s-search-field label="Search" labelAccessibilityVisibility="exclusive" placeholder="Order, customer or phone" value={q}
              onInput={(e) => setQ(val(e))} onChange={(e) => go({ q: val(e) })} />
            <s-select label="Type" labelAccessibilityVisibility="exclusive" value={params.get("type") ?? ""} onChange={(e) => go({ type: val(e) })}>
              {TYPES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
            </s-select>
            <s-select label="Status" labelAccessibilityVisibility="exclusive" value={params.get("status") ?? ""} onChange={(e) => go({ status: val(e) })}>
              {STATUSES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
            </s-select>
          </s-stack>
          <s-table-header-row>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header listSlot="secondary">Customer</s-table-header>
            <s-table-header listSlot="labeled">Message</s-table-header>
            <s-table-header listSlot="labeled">Sent</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
            <s-table-header listSlot="labeled">Reply</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {rows.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>{r.order ?? "—"}</s-table-cell>
                <s-table-cell><s-stack gap="small-300"><s-text>{r.customer ?? "—"}</s-text><s-text color="subdued">+{r.phone}</s-text></s-stack></s-table-cell>
                <s-table-cell>{r.template}</s-table-cell>
                <s-table-cell>{new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</s-table-cell>
                <s-table-cell>
                  <s-stack gap="small-300">
                    <MessageStatus status={r.status} />
                    {r.status === "failed" && r.error && <s-text tone="critical">{r.error}</s-text>}
                    {r.status === "queued" && r.attempts > 0 && <s-text color="subdued">{`Retry ${r.attempts}`}</s-text>}
                  </s-stack>
                </s-table-cell>
                <s-table-cell>{r.reply ? REPLY[r.reply] ?? r.reply : ""}</s-table-cell>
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
      <s-box padding="base"><s-text color="subdued">{`${total.toLocaleString()} message${total === 1 ? "" : "s"}`}</s-text></s-box>
    </s-page>
  );
}
