import { useEffect, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { approvedTemplates } from "../lib/whatsapp/library.server";
import { customLabels } from "../lib/whatsapp/library";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { LockedBanner, checked, useT, useToast, val } from "../components/admin";
import { guarded } from "../components/live";
import { dayLabel } from "../components/ui";
import { Badge, Empty, Kpi, Kpis, Mfs, PageHead, Section, Toggle } from "../components/mfs";
import { cancelRuleMessages } from "../lib/jobs/automation.server";
import { lockedPlan } from "../lib/billing/plans.server";
import { cartHours } from "../lib/core/logic";
import { getCatalog } from "../lib/core/platform.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const isRule = { startsWith: "rule:" };
  const [s, rules, list, cartDefaults, ruleHours, ruleSent, ruleScheduled, codReminders, cartsRecovered] = await Promise.all([
    getSettings(shop),
    db.automationRule.findMany({ where: { shop }, orderBy: { createdAt: "asc" } }),
    approvedTemplates(shop, "automation"),
    getCatalog("catalog_cart_hours"),
    getCatalog("catalog_rule_hours"),
    db.message.count({ where: { shop, type: isRule, status: { in: ["sent", "delivered", "read"] }, sentAt: { gte: since } } }),
    db.message.count({ where: { shop, type: isRule, status: "queued", availableAt: { gt: new Date() } } }),
    db.message.aggregate({ where: { shop, type: "cod_order_verification", createdAt: { gte: since } }, _sum: { remindersSent: true } }),
    db.checkout.count({ where: { shop, status: "recovered", abandonedAt: { gte: since } } }),
  ]);
  const templates = list.map((t) => ({ id: t.id, title: t.title, marketing: t.category === "MARKETING", custom: customLabels(t.vars) }));
  // Rules show the template's name, even when it is no longer in the list.
  // What each rule did in the last 30 days, so a rule that ran but couldn't send says why.
  const ruleRows = await db.message.groupBy({
    by: ["type", "status"],
    where: { shop, type: { in: rules.map((r) => `rule:${r.id}`) }, createdAt: { gte: since } },
    _count: true,
  });
  const lastSkip = await db.message.findMany({
    where: { shop, type: { in: rules.map((r) => `rule:${r.id}`) }, status: { in: ["cancelled", "failed"] }, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    distinct: ["type"],
    select: { type: true, lastError: true },
  });
  const ruleResult = (id: string) => {
    const mine = ruleRows.filter((x) => x.type === `rule:${id}`);
    const n = (st: string[]) => mine.filter((x) => st.includes(x.status)).reduce((t, x) => t + x._count, 0);
    return {
      sent: n(["sent", "delivered", "read"]), waiting: n(["queued", "processing"]), notSent: n(["cancelled", "failed"]),
      why: lastSkip.find((x) => x.type === `rule:${id}`)?.lastError?.replace(/^Not sent: /, "") ?? null,
    };
  };
  const used = await db.libraryTemplate.findMany({ where: { id: { in: rules.flatMap((r) => (r.libraryTemplateId ? [r.libraryTemplateId] : [])) } }, select: { id: true, title: true, category: true } });
  const titles = Object.fromEntries(used.map((t) => [t.id, t.title]));
  const offers = new Set(used.filter((t) => t.category === "MARKETING").map((t) => t.id));
  return {
    s: {
      ruleVip: s.ruleVip, vipAmount: String(s.vipAmount),
      confirmEnabled: s.confirmEnabled, codReminders: s.retries > 0, cartStep1: s.cartStep1, cartStep2: s.cartStep2, cartStep3: s.cartStep3, reviewEnabled: s.reviewEnabled,
    },
    built: { retries: s.retries, wait: s.retryWaitHours, cartHours: cartHours(s, cartDefaults), cartDiscounts: s.cartDiscounts, reviewDays: s.reviewDelayDays },
    rules: rules.map((r) => ({ id: r.id, result: ruleResult(r.id), name: r.name, trigger: r.trigger, field: r.field, op: r.op, value: r.value, action: r.action, template: r.libraryTemplateId ? titles[r.libraryTemplateId] ?? "a removed template" : null, tag: r.tag, delayHours: r.delayHours, active: r.active, lastError: r.lastError, tagged: r.tagged, lastRunAt: r.lastRunAt?.toISOString() ?? null, offer: offers.has(r.libraryTemplateId ?? "") })),
    // Wait choices come from Ops > Configuration; a rule's current wait is always offered.
    waits: [...new Set([0, ...ruleHours, ...rules.map((r) => r.delayHours)])].sort((a, b) => a - b),
    results: { ruleSent, ruleScheduled, codReminders: codReminders._sum.remindersSent ?? 0, cartsRecovered },
    templates,
    locked: await lockedPlan(shop, "automations"),
  };
};

const TRIGGERS = ["order_created", "order_tagged", "order_fulfilled"];

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const b = (await request.json()) as Record<string, string | boolean | string[]>;
  if (b.intent === "standard") {
    // Only the switch that was changed is sent, so two quick changes (or another open tab) can't undo each other.
    // Order confirmation is the core rule: it is switched on or off in Orders & COD, not here.
    const patch: Record<string, boolean | number> = {};
    for (const k of ["ruleVip", "cartStep1", "cartStep2", "cartStep3", "reviewEnabled"]) if (k in b) patch[k] = Boolean(b[k]);
    if ("vipAmount" in b) {
      patch.vipAmount = Number(b.vipAmount);
      if (!(patch.vipAmount > 0)) return { ok: false, message: "Enter an order value above 0" };
    }
    // Reminders are a count: off is 0, turning them back on restores one reminder.
    if ("codReminders" in b) patch.retries = b.codReminders ? Math.max((await getSettings(shop)).retries, 1) : 0;
    if (!Object.keys(patch).length) return { ok: false, message: "Nothing to change" };
    await updateSettings(shop, patch);
    return { ok: true, message: "Automation saved" };
  }
  if (b.intent === "toggle") {
    await db.automationRule.updateMany({ where: { id: String(b.id), shop }, data: { active: Boolean(b.active) } });
    const dropped = b.active ? 0 : await cancelRuleMessages(shop, String(b.id));
    return { ok: true, message: b.active ? "Rule turned on" : `Rule turned off${dropped ? `. ${dropped} waiting message${dropped === 1 ? "" : "s"} cancelled` : ""}` };
  }
  if (b.intent === "delete") {
    await db.automationRule.deleteMany({ where: { id: String(b.id), shop } });
    await cancelRuleMessages(shop, String(b.id));
    return { ok: true, message: "Rule deleted" };
  }
  const name = String(b.name ?? "").trim().slice(0, 80);
  const value = String(b.value ?? "").trim();
  const action = String(b.action);
  const delayHours = action === "send" ? Number(b.delayHours ?? 0) : 0;
  if (!name) return { ok: false, message: "Give the rule a name" };
  // Only values the form offers; anything else is a crafted request.
  if (action !== "send" && action !== "tag") return { ok: false, message: "Choose what the rule does" };
  if (b.field && !(String(b.field) in FIELD)) return { ok: false, message: "Choose a valid condition" };
  if (b.field === "total" && !["gt", "lt"].includes(String(b.op))) return { ok: false, message: "Choose above or below" };
  if (b.field === "total" && !Number.isFinite(Number(value))) return { ok: false, message: "Enter an amount" };
  const tpl = action === "send" ? (await approvedTemplates(shop, "automation")).find((t) => t.id === b.template) : null;
  if (action === "send" && !tpl) return { ok: false, message: "Choose a message template" };
  const labels = tpl ? customLabels(tpl.vars) : [];
  const custom = labels.map((_, i) => String((Array.isArray(b.custom) ? b.custom : [])[i] ?? "").trim().slice(0, 200));
  const missing = labels.find((_, i) => !custom[i]);
  if (missing) return { ok: false, message: `Enter the ${missing.toLowerCase()}` };
  if (!TRIGGERS.includes(String(b.trigger))) return { ok: false, message: "Choose when the rule runs" };
  if (action === "tag" && !String(b.tag ?? "").trim()) return { ok: false, message: "Enter the tag to add" };
  if (b.field && !value) return { ok: false, message: "Enter the condition value" };
  if (!Number.isInteger(delayHours) || delayHours < 0 || delayHours > 720) return { ok: false, message: "Choose how long to wait" };
  await db.automationRule.create({
    data: { shop, name, trigger: String(b.trigger), field: String(b.field) || null, op: String(b.op) || null, value: value || null, action, libraryTemplateId: tpl?.id ?? null, customValues: JSON.stringify(custom), tag: action === "tag" ? String(b.tag).trim() : null, delayHours },
  });
  return { ok: true, message: "Rule created" };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

const TRIGGER: Record<string, string> = { order_created: "Order placed", order_tagged: "Order tagged", order_fulfilled: "Order fulfilled" };
const TRIGGER_HELP: Record<string, string> = {
  order_created: "Runs when a new order comes in.",
  order_tagged: "Runs when an order that has tags is updated, for example after you add a tag in Shopify.",
  order_fulfilled: "Runs when you fulfil an order. Only for customers who got a WhatsApp confirmation.",
};
const FIELD: Record<string, string> = { total: "Order value", tag: "Tag", city: "City", payment: "Payment" };
const blank = { name: "", trigger: "order_created", field: "", op: "gt", value: "", action: "send", template: "", custom: [] as string[], tag: "", delayHours: "0" };

const hrs = (h: number) => `${h} hour${h === 1 ? "" : "s"}`;
/** 0 -> "Right away", 48 -> "2 days", 6 -> "6 hours". */
const waitLabel = (h: number) => (h === 0 ? "Right away" : h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : hrs(h));

type Condition = { field: string | null; op: string | null; value: string | null };
const condition = (r: Condition) => {
  if (!r.field) return "";
  if (r.field === "total") return `order value is ${r.op === "lt" ? "below" : "above"} ${r.value}`;
  if (r.field === "payment") return `payment is ${r.value === "cod" ? "cash on delivery" : "prepaid"}`;
  return `${(FIELD[r.field] ?? r.field).toLowerCase()} is ${r.value}`;
};
const thenText = (r: { action: string; tag: string | null; template: string | null; delayHours: number }) =>
  r.action === "tag" ? `Add tag ${r.tag}` : `Send ${r.template ?? "a template"}${r.delayHours ? `, ${waitLabel(r.delayHours).toLowerCase()} later` : ""}`;

export default function Automations() {
  const t = useT();
  const { s, built, rules, waits, results, templates, locked } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const [form, setForm] = useState(blank);
  const [tried, setTried] = useState(false);
  const [doomed, setDoomed] = useState<{ id: string; name: string; waiting: number } | null>(null); // rule in the Delete window
  const post = (data: Record<string, string | boolean | string[]>) => f.submit(data, { method: "post", encType: "application/json" });

  useEffect(() => {
    if (f.state !== "idle" || !f.data) return;
    toast(f.data.message, !f.data.ok);
    if (f.data.ok && f.data.message === "Rule created") {
      setForm(blank);
      setTried(false);
    }
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Problems with the new rule, shown next to the fields after the first "Add rule" click.
  const problems = {
    name: !form.name.trim() ? "Give the rule a name" : undefined,
    value: form.field && !form.value.trim() ? "Enter the condition value" : undefined,
    template: form.action === "send" && !form.template ? "Choose a message template" : undefined,
    custom: form.action === "send" && templates.find((x) => x.id === form.template)?.custom.some((_, i) => !form.custom[i]?.trim()) ? "Fill in the template's text" : undefined,
    tag: form.action === "tag" && !form.tag.trim() ? "Enter the tag to add" : undefined,
  };
  const show = (k: keyof typeof problems) => (tried ? problems[k] : undefined);
  const chosen = templates.find((x) => x.id === form.template);
  const when = `When ${TRIGGER[form.trigger].toLowerCase()}${form.field && form.value.trim() ? ` and ${condition({ ...form, value: form.value.trim() })}` : ""}`;
  const summary = `${when} → ${thenText({ action: form.action, tag: form.tag.trim() || "…", template: chosen?.title ?? null, delayHours: form.action === "send" ? Number(form.delayHours) : 0 })}`;

  const Standard = ({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) => (
    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
      <s-stack gap="small-300"><s-text type="strong">{title}</s-text><s-text color="subdued">{detail}</s-text></s-stack>
      {children}
    </s-stack>
  );

  const create = () => post({ intent: "create", ...form, custom: chosen?.custom.map((_, i) => form.custom[i] ?? "") ?? [] });

  return (
    <s-page heading={t("Automations")}>
      <s-modal id="delete-rule" heading="Delete this rule?">
        <s-paragraph>{`“${doomed?.name ?? ""}” stops running.${doomed?.waiting ? ` ${doomed.waiting} message${doomed.waiting === 1 ? "" : "s"} still waiting to go out won't be sent.` : ""} Messages it already sent stay in your message log.`}</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="delete-rule" command="--hide" onClick={() => doomed && post({ intent: "delete", id: doomed.id })}>Delete rule</s-button>
        <s-button slot="secondary-actions" commandFor="delete-rule" command="--hide">Keep rule</s-button>
      </s-modal>
      <s-modal id="offer-rule" heading="Send this offer for every order?">
        <s-paragraph>{`“${chosen?.title ?? ""}” is an offer and this rule has no condition, so it goes out for every order (${TRIGGER[form.trigger].toLowerCase()}) to customers who signed up for WhatsApp offers.`}</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="offer-rule" command="--hide" onClick={create}>Add rule</s-button>
        <s-button slot="secondary-actions" commandFor="offer-rule" command="--hide">Go back</s-button>
      </s-modal>
      <PageHead icon="zap" title={"Automations"} sub=<>Rules that run by themselves when orders come in.</> />
      {locked && <LockedBanner feature="Automation rules" plan={locked} />}
      <Mfs>
        <Kpis>
          <Kpi hero label="Sent by your rules · 30 days" value={results.ruleSent.toLocaleString()} detail="messages from the rules below" />
          <Kpi label="Scheduled" value={results.ruleScheduled.toLocaleString()} detail="rule messages waiting to send" />
          <Kpi label="COD reminders · 30 days" value={results.codReminders.toLocaleString()} detail="to customers who didn't reply" />
          <Kpi label="Carts recovered · 30 days" value={results.cartsRecovered.toLocaleString()} detail="bought after a reminder" />
        </Kpis>
      </Mfs>

      <Section heading="Standard rules" sub="Ready to use. Turn each one on or off">
        <s-stack gap="base">
          <s-paragraph color="subdued">COD reminders are set in Orders & COD and delivery mode in Settings → WhatsApp, so you set them once for every rule.</s-paragraph>
          <Standard title="Order placed → send confirmation" detail="The core message: every new order gets a WhatsApp confirmation. Turned on or off in Orders & COD.">
            <s-stack direction="inline" gap="base" alignItems="center">
              <Badge tone="info">Core</Badge>
              {s.confirmEnabled ? <Badge tone="yes">On</Badge> : <Badge tone="no">Off</Badge>}
              <s-button variant="tertiary" href="/app/cod">Settings</s-button>
            </s-stack>
          </Standard>
          {(
            [
              ["codReminders", "COD with no reply → send a reminder", `${Math.max(built.retries, 1)} reminder${built.retries > 1 ? "s" : ""}, every ${built.wait} hours`, "/app/cod#reminders"],
              ["cartStep1", `Cart abandoned ${hrs(built.cartHours[0])} → reminder`, "A friendly nudge with a link back to the cart.", "/app/cod/cart"],
              ["cartStep2", `Cart abandoned ${hrs(built.cartHours[1])} → reminder`, built.cartDiscounts ? "Includes a single-use discount code for this customer." : "A second reminder with the cart link.", "/app/cod/cart"],
              ["cartStep3", `Cart abandoned ${hrs(built.cartHours[2])} → final reminder`, built.cartDiscounts ? "Last reminder with a bigger discount." : "Last reminder before the cart counts as lost.", "/app/cod/cart"],
              ["reviewEnabled", "Order shipped → ask for a review", `${built.reviewDays} days after shipping.`, "/app/settings/reviews"],
            ] as const
          ).map(([key, title, detail, href]) => (
            <s-stack key={key} gap="base">
              <s-divider />
              <Standard title={title} detail={detail}>
                <s-stack direction="inline" gap="base" alignItems="center">
                  <s-button variant="tertiary" href={href}>Settings</s-button>
                  <Toggle label={title} labelAccessibilityVisibility="exclusive" checked={s[key]} onChange={(e) => post({ intent: "standard", [key]: checked(e) })} />
                </s-stack>
              </Standard>
            </s-stack>
          ))}
          <s-divider />
          <Toggle label="High-value order → tag VIP" details="Adds a VIP tag to the order and to the customer in Shopify, so you can find VIP customers and target them in campaigns."
            checked={s.ruleVip} onChange={(e) => post({ intent: "standard", ruleVip: checked(e) })} />
          {s.ruleVip && (
            <s-number-field label="Order value above" value={s.vipAmount} min={1} onChange={(e) => post({ intent: "standard", vipAmount: val(e) })} />
          )}
        </s-stack>
      </Section>

      <Section heading="Your rules" sub="Custom rules you added" flush>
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
                  <s-table-cell><s-stack gap="small-300"><s-text>{r.name}</s-text>
                    <s-text color="subdued">{r.action === "tag"
                      ? (r.tagged ? `Tagged ${r.tagged.toLocaleString()} order${r.tagged === 1 ? "" : "s"}${r.lastRunAt ? ` · last on ${dayLabel(r.lastRunAt)}` : ""}` : "Hasn't run yet")
                      : r.result.sent + r.result.waiting + r.result.notSent
                      ? `Last 30 days: ${r.result.sent} sent${r.result.waiting ? ` · ${r.result.waiting} waiting` : ""}${r.result.notSent ? ` · ${r.result.notSent} not sent${r.result.why ? ` (${r.result.why.charAt(0).toLowerCase()}${r.result.why.slice(1)})` : ""}` : ""}`
                      : "Hasn't run yet"}</s-text>{r.lastError && <s-text tone="critical">{r.lastError}</s-text>}</s-stack></s-table-cell>
                  <s-table-cell>{`${TRIGGER[r.trigger] ?? r.trigger}${r.field ? ` · ${condition(r)}` : ""}`}</s-table-cell>
                  <s-table-cell><s-stack gap="small-300"><s-text>{thenText(r)}</s-text>{r.offer && <s-text color="subdued">Offer: only to customers who signed up for WhatsApp offers</s-text>}</s-stack></s-table-cell>
                  <s-table-cell>{r.active ? <Badge tone="yes">Active</Badge> : <Badge>Inactive</Badge>}</s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small">
                      <s-button variant="tertiary" onClick={() => post({ intent: "toggle", id: r.id, active: !r.active })}>{r.active ? "Turn off" : "Turn on"}</s-button>
                      <s-button variant="tertiary" tone="critical" commandFor="delete-rule" command="--show" onClick={() => setDoomed({ id: r.id, name: r.name, waiting: r.result.waiting })}>Delete</s-button>
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <Empty title="No custom rules yet">Add a rule below, for example: two days after an order is fulfilled, send a how-to-use template.</Empty>
        )}
      </Section>

      <Section heading="Add a rule" sub="When something happens to an order, send a template or add a tag">
        <s-stack gap="base">
          <s-text-field label="Rule name" value={form.name} error={show("name")} onInput={(e) => setForm({ ...form, name: val(e) })} />
          <s-select label="When" value={form.trigger} details={TRIGGER_HELP[form.trigger]} onChange={(e) => setForm({ ...form, trigger: val(e) })}>
            <s-option value="order_created">Order placed</s-option>
            <s-option value="order_tagged">Order tagged</s-option>
            <s-option value="order_fulfilled">Order fulfilled</s-option>
          </s-select>
          <s-select label="Only if" value={form.field} onChange={(e) => setForm({ ...form, field: val(e), value: "" })}>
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
            <s-select label="Payment" value={form.value} error={show("value")} onChange={(e) => setForm({ ...form, value: val(e) })}>
              <s-option value="">Choose</s-option>
              <s-option value="cod">Cash on delivery</s-option>
              <s-option value="prepaid">Prepaid</s-option>
            </s-select>
          ) : form.field ? (
            <s-text-field label="Value" value={form.value} error={show("value")} onInput={(e) => setForm({ ...form, value: val(e) })} />
          ) : null}
          <s-select label="Then" value={form.action} onChange={(e) => setForm({ ...form, action: val(e) })}>
            <s-option value="send">Send a WhatsApp template</s-option>
            <s-option value="tag">Add an order tag</s-option>
          </s-select>
          {form.action === "send" ? (
            <>
              <s-select label="Template" value={form.template} disabled={!templates.length} error={show("template")}
                details={chosen?.marketing ? "Offer message: only sent to customers who signed up for WhatsApp offers." : "Ready-made messages approved by WhatsApp. Name, order number and store are filled in for you."}
                onChange={(e) => setForm({ ...form, template: val(e), custom: [] })}>
                {templates.length
                  ? [<s-option key="" value="">Choose a template</s-option>, ...templates.map((x) => <s-option key={x.id} value={x.id}>{`${x.title}${x.marketing ? " · Offer" : ""}`}</s-option>)]
                  : <s-option value="">No templates available yet</s-option>}
              </s-select>
              {chosen?.custom.map((l, i) => (
                <s-text-field key={`${chosen.id}-${i}`} label={l} value={form.custom[i] ?? ""} error={tried && !form.custom[i]?.trim() ? `Enter the ${l.toLowerCase()}` : undefined}
                  onInput={(e) => { const custom = [...form.custom]; custom[i] = val(e); setForm({ ...form, custom }); }} />
              ))}
              <s-select label="Wait before sending" value={form.delayHours} onChange={(e) => setForm({ ...form, delayHours: val(e) })}>
                {waits.map((h) => <s-option key={h} value={String(h)}>{waitLabel(h)}</s-option>)}
              </s-select>
            </>
          ) : (
            <s-text-field label="Tag" value={form.tag} error={show("tag")} onInput={(e) => setForm({ ...form, tag: val(e) })} />
          )}
          <s-banner tone="info">{summary}</s-banner>
          <s-stack direction="inline" justifyContent="end">
            <s-button variant="primary" loading={f.state !== "idle"}
              onClick={() => {
                setTried(true);
                if (Object.values(problems).some(Boolean)) return;
                // An offer on every single order is rarely intended: ask first.
                if (form.action === "send" && chosen?.marketing && !form.field) (document.getElementById("offer-rule") as unknown as { showOverlay: () => void }).showOverlay();
                else create();
              }}>Add rule</s-button>
          </s-stack>
        </s-stack>
      </Section>
    </s-page>
  );
}
