// Ops: change a shop's own settings for them (support), and turn its automation rules on or off.
// Every change is saved through updateSettings, so it lands in "Recent setting changes" with the admin's name.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { PageHead, ShopTabs } from "../components/ui";

type Field = { key: string; label: string; kind: "bool" | "int" | "num" | "text" | "select"; min?: number; max?: number; options?: [string, string][]; help?: string };

const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: "Orders & COD",
    fields: [
      { key: "confirmEnabled", label: "Send order confirmations", kind: "bool" },
      { key: "codVerify", label: "COD orders get Confirm / Cancel buttons", kind: "bool" },
      { key: "cancelOnNo", label: "Cancel the order when the customer taps Cancel", kind: "bool" },
      { key: "cancelAfterHours", label: "Auto-cancel after no reply (hours, 0 = never)", kind: "int", min: 0, max: 720 },
      { key: "retries", label: "COD reminders", kind: "int", min: 0, max: 10 },
      { key: "retryWaitHours", label: "Hours between reminders", kind: "int", min: 1, max: 168 },
      { key: "codOtpHighRisk", label: "Verification code for high-risk COD orders", kind: "bool" },
      { key: "payLinkOffer", label: "Offer a pay-now link after COD confirmation", kind: "bool" },
    ],
  },
  {
    title: "Cart recovery",
    fields: [
      { key: "cartStep1", label: "Reminder 1", kind: "bool" },
      { key: "cartStep2", label: "Reminder 2", kind: "bool" },
      { key: "cartStep3", label: "Reminder 3", kind: "bool" },
      { key: "cartDiscounts", label: "Discount codes on reminders 2 and 3", kind: "bool" },
      { key: "cartDiscount2", label: "Reminder 2 discount (%)", kind: "int", min: 1, max: 90 },
      { key: "cartDiscount3", label: "Reminder 3 discount (%)", kind: "int", min: 1, max: 90 },
    ],
  },
  {
    title: "Reviews, self-service and automations",
    fields: [
      { key: "reviewEnabled", label: "Ask for a review after shipping", kind: "bool" },
      { key: "reviewDelayDays", label: "Days after shipping", kind: "int", min: 1, max: 60 },
      { key: "reviewUrl", label: "Review link", kind: "text" },
      { key: "ssReturns", label: "Self-service: returns", kind: "bool" },
      { key: "ssAddress", label: "Self-service: address change", kind: "bool" },
      { key: "ssReorder", label: "Self-service: reorder", kind: "bool" },
      { key: "crossSell", label: "Cross-sell after a good review", kind: "bool" },
      { key: "ruleVip", label: "Tag high-value orders VIP", kind: "bool" },
      { key: "vipAmount", label: "VIP order value above", kind: "num", min: 1, max: 10_000_000 },
    ],
  },
  {
    title: "Messages and delivery",
    fields: [
      { key: "messageStyle", label: "Message style", kind: "select", options: [["friendly", "Friendly"], ["professional", "Professional"], ["concise", "Concise"]] },
      { key: "deliveryPriority", label: "Delivery priority", kind: "select", options: [["high", "High"], ["normal", "Normal"], ["cost", "Cost-saving"]] },
      { key: "ownerPhone", label: "Owner phone for the weekly AI digest", kind: "text" },
    ],
  },
  {
    title: "Analytics",
    fields: [
      { key: "excludeTestOrders", label: "Leave out test orders", kind: "bool" },
      { key: "excludeCancelled", label: "Leave out cancelled orders", kind: "bool" },
      { key: "salesMeasure", label: "Sales measure", kind: "select", options: [["total", "Total (tax and shipping included)"], ["net", "Net"]] },
    ],
  },
];
const FIELDS = GROUPS.flatMap((g) => g.fields);

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const shop = params.shop!;
  const s = await db.shopSettings.findUnique({ where: { shop } });
  if (!s) throw new Response("Unknown shop", { status: 404 });
  const rules = await db.automationRule.findMany({ where: { shop }, orderBy: { createdAt: "asc" } });
  const titles = Object.fromEntries((await db.libraryTemplate.findMany({ select: { id: true, title: true } })).map((t) => [t.id, t.title]));
  const values = Object.fromEntries(FIELDS.map((f) => [f.key, (s as Record<string, unknown>)[f.key] ?? null])) as Record<string, string | number | boolean | null>;
  return {
    role, shop, values,
    rules: rules.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, action: r.action, template: r.libraryTemplateId ? titles[r.libraryTemplateId] ?? "a removed template" : null, tag: r.tag, delayHours: r.delayHours, active: r.active, lastError: r.lastError })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true);
  const shop = params.shop!;
  const f = await request.formData();
  await getSettings(shop);
  if (f.get("intent") === "rule") {
    const active = f.get("active") === "true";
    const { count } = await db.automationRule.updateMany({ where: { id: String(f.get("id")), shop }, data: { active } });
    if (count) await audit(actor, active ? "rule_on" : "rule_off", shop, String(f.get("name") ?? ""));
    return { ok: true, message: active ? "Rule turned on." : "Rule turned off." };
  }
  if (f.get("intent") === "rule_delete") {
    const { count } = await db.automationRule.deleteMany({ where: { id: String(f.get("id")), shop } });
    if (count) await audit(actor, "rule_delete", shop, String(f.get("name") ?? ""));
    return { ok: true, message: "Rule deleted." };
  }
  // Settings form: checkboxes are absent when off.
  const before = (await db.shopSettings.findUnique({ where: { shop } })) as Record<string, unknown> | null;
  const data: Record<string, string | number | boolean | null> = {};
  for (const fd of FIELDS) {
    const raw = f.get(fd.key);
    if (fd.kind === "bool") data[fd.key] = raw === "on";
    else if (fd.kind === "int" || fd.kind === "num") {
      const n = Number(raw);
      if (raw === null || String(raw).trim() === "" || !Number.isFinite(n) || (fd.kind === "int" && !Number.isInteger(n)) || n < (fd.min ?? 0) || n > (fd.max ?? Infinity)) {
        return { ok: false, message: `${fd.label}: enter ${fd.kind === "int" ? "a whole number" : "a number"} from ${fd.min} to ${fd.max}.` };
      }
      data[fd.key] = n;
    } else if (fd.kind === "select") {
      const v = String(raw ?? "");
      if (!fd.options!.some(([k]) => k === v) && v !== before?.[fd.key]) return { ok: false, message: `${fd.label}: choose an option.` };
      data[fd.key] = v;
    } else {
      const v = String(raw ?? "").trim().slice(0, 300);
      if (fd.key === "reviewUrl" && v && !/^https:\/\//.test(v)) return { ok: false, message: "Review link must start with https://" };
      data[fd.key] = v || null;
    }
  }
  const changed = FIELDS.filter((fd) => before?.[fd.key] !== data[fd.key]).map((fd) => fd.key);
  if (!changed.length) return { ok: true, message: "Nothing changed." };
  await updateSettings(shop, Object.fromEntries(changed.map((k) => [k, data[k]])), { type: "admin", id: actor });
  await audit(actor, "merchant_settings", shop, changed.join(", "));
  return { ok: true, message: `Saved ${changed.length} setting${changed.length > 1 ? "s" : ""} for the merchant.` };
};

export default function ShopSettingsPage() {
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const r = useFetcher<typeof action>();
  const ro = d.role !== "full";
  return (
    <>
      <PageHead eyebrow={<Link className="link" to="/ops">← All shops</Link>} title={d.shop} lede="The merchant's own settings. Changes here show in their app straight away and in Recent setting changes with your name." />
      <ShopTabs shop={d.shop} role={d.role} />
      {f.data && <div className={f.data.ok ? "toast-ok" : "err"} style={{ marginBottom: 16 }}>{f.data.message}</div>}
      <f.Form method="post">
        <div className="grid g2" style={{ marginBottom: 16 }}>
          {GROUPS.map((g) => (
            <div key={g.title} className="card pad stack" style={{ gap: 10 }}>
              <div className="t">{g.title}</div>
              {g.fields.map((fd) => {
                const v = d.values[fd.key];
                if (fd.kind === "bool") {
                  return <label key={fd.key} className="row small" style={{ gap: 8 }}><input type="checkbox" name={fd.key} defaultChecked={Boolean(v)} disabled={ro} />{fd.label}</label>;
                }
                return (
                  <label key={fd.key} className="field">
                    <span className="label">{fd.label}</span>
                    {fd.kind === "select" ? (
                      <select className="select" name={fd.key} defaultValue={String(v ?? "")} disabled={ro}>
                        {/* A value outside the list (set elsewhere) stays selectable, so saving never changes it by accident. */}
                        {[...fd.options!, ...(fd.options!.some(([k]) => k === v) ? [] : [[String(v), String(v)] as [string, string]])].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    ) : (
                      <input className={`input${fd.kind === "text" ? "" : " num"}`} name={fd.key} type={fd.kind === "text" ? "text" : "number"} min={fd.min} max={fd.max} step={fd.kind === "num" ? "any" : 1} defaultValue={v === null ? "" : String(v)} disabled={ro} />
                    )}
                  </label>
                );
              })}
            </div>
          ))}
        </div>
        <div className="row" style={{ marginBottom: 24 }}>
          <button className="btn primary" disabled={ro || f.state !== "idle"}>Save the merchant&apos;s settings</button>
          <span className="small faint">Only the settings you changed are saved.</span>
        </div>
      </f.Form>

      <div className="card">
        <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">Automation rules</div><div className="st">The merchant&apos;s own rules from their Automations page.</div></div></div>
        {r.data && <div className="toast-ok" style={{ margin: "0 20px 10px" }}>{r.data.message}</div>}
        <table className="tbl">
          <thead><tr><th>Rule</th><th>When</th><th>Then</th><th>Status</th><th /></tr></thead>
          <tbody>{d.rules.map((x) => (
            <tr key={x.id}>
              <td>{x.name}{x.lastError && <div className="small" style={{ color: "var(--no)" }}>{x.lastError}</div>}</td>
              <td className="small">{x.trigger.replace("order_", "Order ")}</td>
              <td className="small">{x.action === "tag" ? `Add tag ${x.tag}` : `Send ${x.template ?? "a template"}${x.delayHours ? ` after ${x.delayHours}h` : ""}`}</td>
              <td className="small">{x.active ? "Active" : "Off"}</td>
              <td className="r"><div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                <button className="btn sm ghost" disabled={ro} onClick={() => r.submit({ intent: "rule", id: x.id, name: x.name, active: String(!x.active) }, { method: "post" })}>{x.active ? "Turn off" : "Turn on"}</button>
                <button className="btn sm ghost" style={{ color: "var(--no)" }} disabled={ro} onClick={() => confirm(`Delete the rule "${x.name}"?`) && r.submit({ intent: "rule_delete", id: x.id, name: x.name }, { method: "post" })}>Delete</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
        {!d.rules.length && <div className="empty">This shop has no custom rules.</div>}
      </div>
    </>
  );
}
