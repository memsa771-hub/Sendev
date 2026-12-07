// Ops: plans and pricing for every shop. Edit each plan (price, length, messages, seats, features),
// run a sale, and manage coupon codes. Full-control and billing-only staff can change these.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { getPlanCatalog, getSale, normalizeCode, setPlanCatalog, setSale } from "../lib/billing/pricing.server";
import { DEFAULT_CATALOG, FEATURES, FEATURE_LABEL, PLANS, usd, type Catalog, type Feature, type PlanName } from "../lib/billing/plans";
import { Badge, PageHead, When } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request, false, true);
  const [catalog, sale, coupons, saved] = await Promise.all([
    getPlanCatalog(),
    getSale(true),
    db.coupon.findMany({ orderBy: { createdAt: "desc" } }),
    db.platformConfig.findUnique({ where: { key: "plan_catalog" } }),
  ]);
  return {
    role, catalog, custom: Boolean(saved),
    sale: sale ? { ...sale, ended: Boolean(sale.until && new Date(sale.until).getTime() < Date.now()) } : null,
    coupons: coupons.map((c) => ({ ...c, plans: JSON.parse(c.plans) as PlanName[], expiresAt: c.expiresAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString() })),
  };
};

type Result = { ok: boolean; message: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { actor } = await requireOps(request, true, true);
  const f = await request.formData();
  const intent = String(f.get("intent"));

  if (intent === "catalog") {
    const current = await getPlanCatalog();
    const next = {} as Catalog;
    for (const p of PLANS) {
      const n = (k: string) => String(f.get(`${p}.${k}`) ?? "").trim();
      const price = p === "Free" ? 0 : Number(n("price"));
      const days = Number(n("days"));
      const messages = n("messages") === "" ? null : Number(n("messages"));
      const seats = n("seats") === "" ? null : Number(n("seats"));
      const aiTokens = n("aiTokens") === "" ? null : Number(n("aiTokens"));
      if (!(price >= 0.5) && p !== "Free") return { ok: false, message: `${p}: price must be at least $0.50 (Shopify's minimum charge).` };
      if (!Number.isInteger(days) || days < 1 || days > 3650) return { ok: false, message: `${p}: length must be 1 to 3650 days.` };
      if (messages !== null && (!Number.isInteger(messages) || messages < 0)) return { ok: false, message: `${p}: messages must be a whole number, or empty for unlimited.` };
      if (seats !== null && (!Number.isInteger(seats) || seats < 0)) return { ok: false, message: `${p}: seats must be a whole number, or empty for unlimited.` };
      if (aiTokens !== null && (!Number.isInteger(aiTokens) || aiTokens < 0)) return { ok: false, message: `${p}: AI tokens must be a whole number, or empty for unlimited.` };
      next[p] = {
        price: Math.round(price * 100) / 100, days, messages, seats, aiTokens,
        support: n("support").slice(0, 80) || current[p].support,
        features: f.getAll(`${p}.features`).map(String).filter((x): x is Feature => (FEATURES as string[]).includes(x)),
      };
    }
    const changes = PLANS.flatMap((p) => (["price", "days", "messages", "seats", "aiTokens", "support", "features"] as const)
      .filter((k) => JSON.stringify(current[p][k]) !== JSON.stringify(next[p][k]))
      .map((k) => `${p} ${k}: ${JSON.stringify(current[p][k])} → ${JSON.stringify(next[p][k])}`));
    if (!changes.length) return { ok: true, message: "Nothing changed." };
    // Matching the defaults exactly counts as "default pricing", not an edit.
    await setPlanCatalog(JSON.stringify(next) === JSON.stringify(DEFAULT_CATALOG) ? null : next);
    await audit(actor, "plan_catalog", null, changes.join("; ").slice(0, 1000));
    return { ok: true, message: changes.length ? `Saved ${changes.length} change${changes.length > 1 ? "s" : ""}. New prices apply to new purchases; shops already on a plan keep what they paid for.` : "Nothing changed." };
  }
  if (intent === "catalog_reset") {
    await setPlanCatalog(null);
    await audit(actor, "plan_catalog", null, "reset to the default pricing");
    return { ok: true, message: "Plans are back to the default pricing." };
  }
  if (intent === "sale") {
    const raw = String(f.get("percent") ?? "").trim();
    if (!raw) {
      await setSale(null);
      await audit(actor, "plan_sale", null, "ended");
      return { ok: true, message: "Sale ended." };
    }
    const percent = Number(raw);
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) return { ok: false, message: "Sale must be 1 to 100% off." };
    const until = String(f.get("until") ?? "").trim();
    if (until && new Date(`${until}T23:59:59`).getTime() < Date.now()) return { ok: false, message: "The end date is in the past." };
    const plans = f.getAll("plans").map(String).filter((p): p is PlanName => (PLANS as string[]).includes(p) && p !== "Free");
    const label = String(f.get("label") ?? "").trim().slice(0, 80);
    await setSale({ percent, until: until ? new Date(`${until}T23:59:59`).toISOString() : null, plans, label });
    await audit(actor, "plan_sale", null, `${percent}% off ${plans.length ? plans.join(", ") : "all plans"}${until ? ` until ${until}` : ""}`);
    return { ok: true, message: `Sale is on: ${percent}% off. Merchants see it on their Plan page.` };
  }
  if (intent === "coupon_save") {
    const code = normalizeCode(String(f.get("code") ?? ""));
    const percent = Number(f.get("percent"));
    const maxRaw = String(f.get("maxUses") ?? "").trim();
    const maxUses = maxRaw ? Number(maxRaw) : null;
    const exp = String(f.get("expiresAt") ?? "").trim();
    const plans = f.getAll("plans").map(String).filter((p) => (PLANS as string[]).includes(p) && p !== "Free");
    if (code.length < 3 || code.length > 30) return { ok: false, message: "Code must be 3 to 30 letters or numbers." };
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) return { ok: false, message: "Coupon must be 1 to 100% off." };
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) return { ok: false, message: "Max uses must be 1 or more, or empty for no limit." };
    const data = {
      percent, maxUses, plans: JSON.stringify(plans), note: String(f.get("note") ?? "").trim().slice(0, 200) || null,
      expiresAt: exp ? new Date(`${exp}T23:59:59`) : null,
    };
    const existing = await db.coupon.findUnique({ where: { code } });
    if (f.get("mode") === "create" && existing) return { ok: false, message: `${code} already exists. Edit it in the list.` };
    await db.coupon.upsert({ where: { code }, create: { code, ...data, createdBy: actor }, update: data });
    await audit(actor, existing ? "coupon_edit" : "coupon_create", null, `${code}: ${percent}%${plans.length ? ` on ${plans.join(", ")}` : ""}${maxUses ? `, ${maxUses} uses` : ""}${exp ? `, until ${exp}` : ""}`);
    return { ok: true, message: existing ? `${code} updated.` : `${code} created. Merchants can enter it on their Plan page.` };
  }
  if (intent === "coupon_toggle") {
    const code = String(f.get("code"));
    const active = f.get("active") === "true";
    await db.coupon.updateMany({ where: { code }, data: { active } });
    await audit(actor, active ? "coupon_on" : "coupon_off", null, code);
    return { ok: true, message: active ? `${code} turned on.` : `${code} turned off.` };
  }
  if (intent === "coupon_delete") {
    const code = String(f.get("code"));
    await db.coupon.deleteMany({ where: { code } });
    await db.shopSettings.updateMany({ where: { coupon: code }, data: { coupon: null } });
    await audit(actor, "coupon_delete", null, code);
    return { ok: true, message: `${code} deleted.` };
  }
  return { ok: false, message: "Unknown action" };
};

function PlanChecks({ name, selected, disabled }: { name: string; selected: string[]; disabled: boolean }) {
  return (
    <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
      {PLANS.filter((p) => p !== "Free").map((p) => (
        <label key={p} className="row small" style={{ gap: 6 }}><input type="checkbox" name={name} value={p} defaultChecked={selected.includes(p)} disabled={disabled} />{p}</label>
      ))}
      <span className="small faint">None ticked = every paid plan</span>
    </div>
  );
}

function CouponRow({ c, ro }: { c: Awaited<ReturnType<typeof loader>>["coupons"][number]; ro: boolean }) {
  const f = useFetcher<typeof action>();
  const expired = c.expiresAt && new Date(c.expiresAt).getTime() < Date.now();
  const used = c.maxUses !== null && c.uses >= c.maxUses;
  return (
    <>
      <tr>
        <td className="mono"><b>{c.code}</b>{c.note && <div className="small faint" style={{ fontFamily: "inherit" }}>{c.note}</div>}</td>
        <td className="num">{c.percent}%</td>
        <td className="small">{c.plans.length ? c.plans.join(", ") : "All paid plans"}</td>
        <td className="num">{c.uses}{c.maxUses !== null && ` / ${c.maxUses}`}</td>
        <td className="small">{c.expiresAt ? <When at={c.expiresAt} date /> : "Never"}</td>
        <td>{!c.active ? <Badge k="no">off</Badge> : expired ? <Badge k="hold">expired</Badge> : used ? <Badge k="hold">used up</Badge> : <Badge k="yes" dot>active</Badge>}</td>
        <td className="r">
          <div className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
            <button className="btn sm ghost" disabled={ro} onClick={() => f.submit({ intent: "coupon_toggle", code: c.code, active: String(!c.active) }, { method: "post" })}>{c.active ? "Turn off" : "Turn on"}</button>
            <button className="btn sm ghost" style={{ color: "var(--no)" }} disabled={ro} onClick={() => confirm(`Delete ${c.code}?`) && f.submit({ intent: "coupon_delete", code: c.code }, { method: "post" })}>Delete</button>
          </div>
          {f.data && <div className="small" style={{ color: f.data.ok ? "var(--yes)" : "var(--no)" }}>{f.data.message}</div>}
        </td>
      </tr>
      <tr>
        <td colSpan={7} style={{ paddingTop: 0 }}>
          <details>
            <summary className="small link" style={{ cursor: "pointer" }}>Edit {c.code}</summary>
            <f.Form method="post" className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              <input type="hidden" name="intent" value="coupon_save" />
              <input type="hidden" name="mode" value="edit" />
              <input type="hidden" name="code" value={c.code} />
              <input className="input num" name="percent" type="number" min={1} max={100} defaultValue={c.percent} style={{ width: 80 }} disabled={ro} aria-label="Percent" />
              <span className="small faint">% · max uses</span>
              <input className="input num" name="maxUses" type="number" min={1} defaultValue={c.maxUses ?? ""} placeholder="no limit" style={{ width: 100 }} disabled={ro} aria-label="Max uses" />
              <span className="small faint">until</span>
              <input className="input" name="expiresAt" type="date" defaultValue={c.expiresAt?.slice(0, 10) ?? ""} style={{ width: 160 }} disabled={ro} aria-label="Expires" />
              <input className="input" name="note" defaultValue={c.note ?? ""} placeholder="Note" style={{ width: 200 }} disabled={ro} aria-label="Note" />
              <PlanChecks name="plans" selected={c.plans} disabled={ro} />
              <button className="btn sm" disabled={ro}>Save</button>
            </f.Form>
          </details>
        </td>
      </tr>
    </>
  );
}

export default function OpsPlans() {
  const d = useLoaderData<typeof loader>();
  const cat = useFetcher<typeof action>();
  const sale = useFetcher<typeof action>();
  const add = useFetcher<typeof action>();
  const ro = d.role === "readonly";
  const Msg = ({ r }: { r?: Result }) => (r ? <div className={r.ok ? "toast-ok" : "err"}>{r.message}</div> : null);

  return (
    <>
      <PageHead title="Plans and pricing" lede="What every shop pays and gets. Changes apply to new purchases straight away; for one shop only, use its Plan & billing tab." />

      <cat.Form method="post" className="card" style={{ marginBottom: 16 }}>
        <input type="hidden" name="intent" value="catalog" />
        <div className="card-h"><div><div className="t">Plans {d.custom ? <Badge k="brand">edited</Badge> : <Badge>default pricing</Badge>}</div>
          <div className="st">Empty messages, seats or AI tokens = unlimited. Prices are one-time Shopify charges in USD. AI tokens renew on the 1st of each month (about 15,000 tokens per question).</div></div></div>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Plan</th><th>Price ($)</th><th>Length (days)</th><th>Messages</th><th>Inbox seats</th><th>AI tokens / month</th><th>Support</th></tr></thead>
          <tbody>{PLANS.map((p) => {
            const x = d.catalog[p];
            return (
              <tr key={p}>
                <td><b>{p}</b></td>
                <td>{p === "Free" ? <span className="small faint">Free trial</span> : <input className="input num" name={`${p}.price`} type="number" min={0.5} step="0.01" defaultValue={x.price} style={{ width: 90 }} disabled={ro} aria-label={`${p} price`} />}</td>
                <td><input className="input num" name={`${p}.days`} type="number" min={1} defaultValue={x.days} style={{ width: 80 }} disabled={ro} aria-label={`${p} days`} /></td>
                <td><input className="input num" name={`${p}.messages`} type="number" min={0} defaultValue={x.messages ?? ""} placeholder="unlimited" style={{ width: 110 }} disabled={ro} aria-label={`${p} messages`} /></td>
                <td><input className="input num" name={`${p}.seats`} type="number" min={0} defaultValue={x.seats ?? ""} placeholder="unlimited" style={{ width: 100 }} disabled={ro} aria-label={`${p} seats`} /></td>
                <td><input className="input num" name={`${p}.aiTokens`} type="number" min={0} step={1000} defaultValue={x.aiTokens ?? ""} placeholder="unlimited" style={{ width: 130 }} disabled={ro} aria-label={`${p} AI tokens per month`} /></td>
                <td><input className="input" name={`${p}.support`} defaultValue={x.support} style={{ width: 220 }} disabled={ro} aria-label={`${p} support`} /></td>
              </tr>
            );
          })}</tbody>
        </table></div>
        <div className="pad stack" style={{ gap: 8 }}>
          <div className="t" style={{ fontSize: 14 }}>Features in each plan</div>
          <div style={{ overflowX: "auto" }}><table className="tbl">
            <thead><tr><th>Feature</th>{PLANS.map((p) => <th key={p} style={{ textAlign: "center" }}>{p}</th>)}</tr></thead>
            <tbody>{FEATURES.map((ft) => (
              <tr key={ft}><td className="small">{FEATURE_LABEL[ft]}</td>
                {PLANS.map((p) => <td key={p} style={{ textAlign: "center" }}><input type="checkbox" name={`${p}.features`} value={ft} defaultChecked={d.catalog[p].features.includes(ft)} disabled={ro} aria-label={`${FEATURE_LABEL[ft]} in ${p}`} /></td>)}</tr>
            ))}</tbody>
          </table></div>
          <Msg r={cat.data} />
          <div className="row">
            <button className="btn primary" disabled={ro || cat.state !== "idle"}>Save plans</button>
            {d.custom && <button type="button" className="btn ghost" disabled={ro || cat.state !== "idle"}
              onClick={() => confirm("Put every plan back to the default pricing?") && cat.submit({ intent: "catalog_reset" }, { method: "post" })}>Reset to default pricing</button>}
            <span className="small faint">Default: {PLANS.filter((p) => p !== "Free").map((p) => `${p} ${usd(DEFAULT_CATALOG[p].price)}`).join(", ")}.</span>
          </div>
        </div>
      </cat.Form>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <sale.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <input type="hidden" name="intent" value="sale" />
          <div className="t">Sale for every shop {d.sale && !d.sale.ended ? <Badge k="yes" dot>running</Badge> : d.sale?.ended ? <Badge k="hold">ended</Badge> : null}</div>
          <div className="small faint">Percent off paid plans for every shop, shown as a banner on their Plan page. A shop discount or coupon that gives more wins instead (they don&apos;t add up).</div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <input className="input num" name="percent" type="number" min={1} max={100} defaultValue={d.sale?.percent ?? ""} placeholder="%" style={{ width: 80 }} disabled={ro} aria-label="Sale percent" />
            <span className="small faint">% until</span>
            <input className="input" name="until" type="date" defaultValue={d.sale?.until?.slice(0, 10) ?? ""} style={{ width: 160 }} disabled={ro} aria-label="Sale ends" />
          </div>
          <input className="input" name="label" defaultValue={d.sale?.label ?? ""} placeholder="Banner text, e.g. Eid sale: 20% off" disabled={ro} aria-label="Sale banner" />
          <PlanChecks name="plans" selected={d.sale?.plans ?? []} disabled={ro} />
          <Msg r={sale.data} />
          <div className="row"><button className="btn" disabled={ro || sale.state !== "idle"}>Save sale</button><span className="small faint">Empty % ends the sale.</span></div>
        </sale.Form>

        <add.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <input type="hidden" name="intent" value="coupon_save" />
          <input type="hidden" name="mode" value="create" />
          <div className="t">New coupon code</div>
          <div className="small faint">Merchants type the code on their Plan page; it&apos;s used up when they pay.</div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <input className="input mono" name="code" placeholder="CODE" style={{ width: 150, textTransform: "uppercase" }} disabled={ro} aria-label="Code" />
            <input className="input num" name="percent" type="number" min={1} max={100} placeholder="%" style={{ width: 80 }} disabled={ro} aria-label="Percent off" />
            <input className="input num" name="maxUses" type="number" min={1} placeholder="max uses" style={{ width: 110 }} disabled={ro} aria-label="Max uses" />
            <input className="input" name="expiresAt" type="date" style={{ width: 160 }} disabled={ro} aria-label="Expires" />
          </div>
          <input className="input" name="note" placeholder="Note (internal), e.g. for the Lahore meetup" disabled={ro} aria-label="Note" />
          <PlanChecks name="plans" selected={[]} disabled={ro} />
          <Msg r={add.data} />
          <div><button className="btn primary" disabled={ro || add.state !== "idle"}>Create code</button></div>
        </add.Form>
      </div>

      <div className="card">
        <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Coupon codes ({d.coupons.length})</div></div>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Code</th><th>Off</th><th>Plans</th><th>Used</th><th>Expires</th><th>Status</th><th /></tr></thead>
          <tbody>{d.coupons.map((c) => <CouponRow key={c.code} c={c} ro={ro} />)}</tbody>
        </table></div>
        {!d.coupons.length && <div className="empty">No codes yet.</div>}
      </div>
    </>
  );
}
