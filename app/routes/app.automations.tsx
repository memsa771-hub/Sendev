import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "../whatsapp/config.server";
import { listTemplates } from "../whatsapp/metaTemplates";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { Empty, LockedBanner, checked, useT, useToast, val } from "../components/admin";
import { hasFeature } from "../whatsapp/plans.server";
import { cartHours } from "../whatsapp/logic";
import { getCatalog } from "../whatsapp/platform.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [s, rules, conn, cartDefaults] = await Promise.all([
    getSettings(shop),
    db.automationRule.findMany({ where: { shop }, orderBy: { createdAt: "asc" } }),
    getConnection(shop),
    getCatalog("catalog_cart_hours"),
  ]);
  const meta = conn ? await listTemplates({ ...conn, version: GRAPH_VERSION }).catch(() => []) : [];
  const templates = meta
    .filter((t) => t.status === "APPROVED" && new Set(t.components?.find((c) => c.type === "BODY")?.text?.match(/\{\{\d+\}\}/g) ?? []).size <= 3 && !t.components?.some((c) => c.type === "HEADER" && c.format !== "TEXT"))
    .map((t) => ({ key: `${t.name}|${t.language}`, label: `${t.name} (${t.language})` }));
  return {
    s: {
      ruleVip: s.ruleVip, vipAmount: String(s.vipAmount),
      confirmEnabled: s.confirmEnabled, codReminders: s.retries > 0, cartStep1: s.cartStep1, cartStep2: s.cartStep2, cartStep3: s.cartStep3, reviewEnabled: s.reviewEnabled,
    },
    built: { retries: s.retries, wait: s.retryWaitHours, cartHours: cartHours(s, cartDefaults), cartDiscounts: s.cartDiscounts, reviewDays: s.reviewDelayDays },
    rules: rules.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, field: r.field, op: r.op, value: r.value, action: r.action, template: r.template, tag: r.tag, active: r.active, lastError: r.lastError })),
    templates,
    locked: !(await hasFeature(shop, "automations")),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const b = (await request.json()) as Record<string, string | boolean>;
  if (b.intent === "standard") {
    const amount = Number(b.vipAmount);
    if (!(amount > 0)) return { ok: false, message: "Enter an order value above 0" };
    const cur = await getSettings(shop);
    await updateSettings(shop, {
      ruleVip: Boolean(b.ruleVip), vipAmount: amount,
      confirmEnabled: Boolean(b.confirmEnabled), cartStep1: Boolean(b.cartStep1), cartStep2: Boolean(b.cartStep2), cartStep3: Boolean(b.cartStep3), reviewEnabled: Boolean(b.reviewEnabled),
      // Reminders are a count: off is 0, turning them back on restores one reminder.
      retries: b.codReminders ? Math.max(cur.retries, 1) : 0,
    });
    return { ok: true, message: "Automation saved" };
  }
  if (b.intent === "toggle") {
    await db.automationRule.updateMany({ where: { id: String(b.id), shop }, data: { active: Boolean(b.active) } });
    return { ok: true, message: b.active ? "Rule turned on" : "Rule turned off" };
  }
  if (b.intent === "delete") {
    await db.automationRule.deleteMany({ where: { id: String(b.id), shop } });
    return { ok: true, message: "Rule deleted" };
  }
  const name = String(b.name ?? "").trim().slice(0, 80);
  const value = String(b.value ?? "").trim();
  const action = String(b.action);
  if (!name) return { ok: false, message: "Give the rule a name" };
  if (action === "send" && !b.template) return { ok: false, message: "Choose a message template" };
  if (action === "tag" && !String(b.tag ?? "").trim()) return { ok: false, message: "Enter the tag to add" };
  if (b.field && !value) return { ok: false, message: "Enter the condition value" };
  await db.automationRule.create({
    data: { shop, name, trigger: String(b.trigger), field: String(b.field) || null, op: String(b.op) || null, value: value || null, action, template: action === "send" ? String(b.template) : null, tag: action === "tag" ? String(b.tag).trim() : null },
  });
  return { ok: true, message: "Rule created" };
};

const TRIGGER: Record<string, string> = { order_created: "Order placed", order_tagged: "Order tagged" };
const FIELD: Record<string, string> = { total: "Order value", tag: "Tag", city: "City", payment: "Payment" };
const blank = { name: "", trigger: "order_created", field: "", op: "gt", value: "", action: "send", template: "", tag: "" };

const hrs = (h: number) => `${h} hour${h === 1 ? "" : "s"}`;

export default function Automations() {
  const t = useT();
  const { s, built, rules, templates, locked } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const [form, setForm] = useState({ ...blank, template: templates[0]?.key ?? "" });
  const post = (data: Record<string, string | boolean>) => f.submit(data, { method: "post", encType: "application/json" });

  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    toast(f.data.message, !f.data.ok);
    if (f.data.ok && f.data.message === "Rule created") setForm({ ...blank, template: templates[0]?.key ?? "" });
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const Standard = ({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) => (
    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
      <s-stack gap="small-300"><s-text type="strong">{title}</s-text><s-text color="subdued">{detail}</s-text></s-stack>
      {children}
    </s-stack>
  );

  return (
    <s-page heading={t("Automations")}>
      <s-paragraph color="subdued">{"Rules that run by themselves when orders come in."}</s-paragraph>
      {locked && <LockedBanner feature="Automation rules" plan="Basic" />}
      <s-section heading="Standard rules">
        <s-stack gap="base">
          <s-paragraph color="subdued">Message automations are on by default. Turn off any you don&apos;t want.</s-paragraph>
          {(
            [
              ["confirmEnabled", "Order placed → send confirmation", "Every new order gets a WhatsApp confirmation. Off means no order messages at all.", "/app/cod"],
              ["codReminders", "COD with no reply → send a reminder", `${Math.max(built.retries, 1)} reminder(s), every ${built.wait} hours`, "/app/settings/reminders"],
              ["cartStep1", `Cart abandoned ${hrs(built.cartHours[0])} → reminder`, "A friendly nudge with a link back to the cart.", "/app/cod/cart"],
              ["cartStep2", `Cart abandoned ${hrs(built.cartHours[1])} → reminder`, built.cartDiscounts ? "Includes a single-use discount code for this customer." : "A second reminder with the cart link.", "/app/cod/cart"],
              ["cartStep3", `Cart abandoned ${hrs(built.cartHours[2])} → final reminder`, built.cartDiscounts ? "Last reminder with a bigger discount." : "Last reminder before the cart counts as lost.", "/app/cod/cart"],
              ["reviewEnabled", "Order shipped → ask for a review", `${built.reviewDays} days after shipping.`, "/app/settings/reviews"],
            ] as const
          ).map(([key, title, detail, href], i) => (
            <s-stack key={key} gap="base">
              {i > 0 && <s-divider />}
              <Standard title={title} detail={detail}>
                <s-stack direction="inline" gap="base" alignItems="center">
                  {href && <s-button variant="tertiary" href={href}>Settings</s-button>}
                  <s-switch label={title} labelAccessibilityVisibility="exclusive" checked={s[key]} onChange={(e) => post({ intent: "standard", ...s, [key]: checked(e) })} />
                </s-stack>
              </Standard>
            </s-stack>
          ))}
          <s-divider />
          <s-switch label="High-value order → tag VIP" details="VIP orders go first when delivery priority is High." checked={s.ruleVip} onChange={(e) => post({ intent: "standard", ...s, ruleVip: checked(e) })} />
          {s.ruleVip && (
            <s-number-field label="Order value above" value={s.vipAmount} min={1} onChange={(e) => post({ intent: "standard", ...s, vipAmount: val(e) })} />
          )}
        </s-stack>
      </s-section>

      <s-section heading="Your rules" padding="none">
        {rules.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Rule</s-table-header>
              <s-table-header listSlot="secondary">When</s-table-header>
              <s-table-header listSlot="labeled">Then</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rules.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell><s-stack gap="small-300"><s-text>{r.name}</s-text>{r.lastError && <s-text tone="critical">{r.lastError}</s-text>}</s-stack></s-table-cell>
                  <s-table-cell>{`${TRIGGER[r.trigger]}${r.field ? ` · ${FIELD[r.field]} ${r.field === "total" ? (r.op === "lt" ? "below" : "above") : "is"} ${r.value}` : ""}`}</s-table-cell>
                  <s-table-cell>{r.action === "tag" ? `Add tag ${r.tag}` : `Send ${r.template?.split("|")[0]}`}</s-table-cell>
                  <s-table-cell>{r.active ? <s-badge tone="success">Active</s-badge> : <s-badge>Inactive</s-badge>}</s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small">
                      <s-button variant="tertiary" onClick={() => post({ intent: "toggle", id: r.id, active: !r.active })}>{r.active ? "Turn off" : "Turn on"}</s-button>
                      <s-button variant="tertiary" tone="critical" onClick={() => post({ intent: "delete", id: r.id })}>Delete</s-button>
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <Empty heading="No custom rules yet">Add a rule below, for example: when an order is tagged VIP, send a thank-you template.</Empty>
        )}
      </s-section>

      <s-section heading="Add a rule">
        <s-stack gap="base">
          <s-text-field label="Rule name" value={form.name} onInput={(e) => setForm({ ...form, name: val(e) })} />
          <s-select label="When" value={form.trigger} onChange={(e) => setForm({ ...form, trigger: val(e) })}>
            <s-option value="order_created">Order placed</s-option>
            <s-option value="order_tagged">Order tagged</s-option>
          </s-select>
          <s-select label="Only if" value={form.field} onChange={(e) => setForm({ ...form, field: val(e) })}>
            <s-option value="">Every order</s-option>
            <s-option value="total">Order value</s-option>
            <s-option value="tag">Has tag</s-option>
            <s-option value="city">City is</s-option>
            <s-option value="payment">Payment is</s-option>
          </s-select>
          {form.field === "total" && (
            <s-select label="Compare" value={form.op} onChange={(e) => setForm({ ...form, op: val(e) })}>
              <s-option value="gt">Above</s-option>
              <s-option value="lt">Below</s-option>
            </s-select>
          )}
          {form.field === "payment" ? (
            <s-select label="Payment" value={form.value} onChange={(e) => setForm({ ...form, value: val(e) })}>
              <s-option value="">Choose</s-option>
              <s-option value="cod">Cash on delivery</s-option>
              <s-option value="prepaid">Prepaid</s-option>
            </s-select>
          ) : form.field ? (
            <s-text-field label="Value" value={form.value} onInput={(e) => setForm({ ...form, value: val(e) })} />
          ) : null}
          <s-select label="Then" value={form.action} onChange={(e) => setForm({ ...form, action: val(e) })}>
            <s-option value="send">Send a WhatsApp template</s-option>
            <s-option value="tag">Add an order tag</s-option>
          </s-select>
          {form.action === "send" ? (
            <s-select label="Template" value={form.template} disabled={!templates.length} details="Approved templates with up to three variables: name, order number, store." onChange={(e) => setForm({ ...form, template: val(e) })}>
              {templates.length ? templates.map((x) => <s-option key={x.key} value={x.key}>{x.label}</s-option>) : <s-option value="">No approved templates yet</s-option>}
            </s-select>
          ) : (
            <s-text-field label="Tag" value={form.tag} onInput={(e) => setForm({ ...form, tag: val(e) })} />
          )}
          <s-stack direction="inline" justifyContent="end">
            <s-button variant="primary" loading={f.state !== "idle"} onClick={() => post({ intent: "create", ...form })}>Add rule</s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}
