import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { activatePurchase, grantPlan, planStatus } from "../whatsapp/plans.server";
import { FEATURE_LABEL, INCLUDED_EVERYWHERE, PLANS, durationLabel, type Feature, type PlanName } from "../whatsapp/plans";
import { billingEvent, couponProblem, getPlanCatalog, getSale, normalizeCode, offerFor } from "../whatsapp/pricing.server";
import { updateSettings } from "../whatsapp/settings.server";
import { useT, useToast } from "../components/admin";
import { Badge, Card, Kpi, Kpis, Mfs } from "../components/mfs";

const isTest = process.env.NODE_ENV !== "production";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  // Picks up a purchase approved on Shopify's payment page.
  const check = await billing.check({ isTest });
  for (const p of check.oneTimePurchases) await activatePurchase(session.shop, p);
  const [catalog, sale, s] = await Promise.all([
    getPlanCatalog(),
    getSale(),
    db.shopSettings.findUnique({ where: { shop: session.shop }, select: { discountPct: true, discountUntil: true, coupon: true } }),
  ]);
  const [st, seats] = await Promise.all([planStatus(session.shop, catalog), db.inboxSeat.findMany({ where: { shop: session.shop }, orderBy: { createdAt: "asc" } })]);
  const need = new URL(request.url).searchParams.get("need") as Feature | null;
  const offers = Object.fromEntries(await Promise.all(PLANS.map(async (p) => [p, await offerFor(session.shop, p, { catalog, sale, settings: s ?? undefined })])));
  const couponIssue = s?.coupon ? await couponProblem(s.coupon) : null;
  return {
    catalog,
    offers,
    sale: sale ? { label: sale.label || `${sale.percent}% off`, until: sale.until } : null,
    coupon: s?.coupon ?? null,
    couponIssue,
    plan: st.plan,
    active: st.active,
    endsAt: st.endsAt?.toISOString() ?? null,
    used: st.used,
    limit: st.limit,
    seatLimit: st.seats,
    devStore: st.devStore && !st.override,
    override: st.override,
    seats: seats.map((x) => ({ staff: x.staff, since: x.createdAt.toISOString() })),
    grants: st.grants,
    need: need && need in FEATURE_LABEL ? { label: FEATURE_LABEL[need], plan: PLANS.find((p) => catalog[p].features.includes(need)) ?? "Business" } : null,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "seat") {
    await db.inboxSeat.deleteMany({ where: { shop: session.shop, staff: String(form.get("staff")) } });
    return { message: "Seat freed" };
  }
  if (form.get("intent") === "coupon") {
    const code = normalizeCode(String(form.get("code") ?? ""));
    if (!code) {
      await updateSettings(session.shop, { coupon: null }, { type: "merchant", id: session.shop });
      return { message: "Code removed" };
    }
    const problem = await couponProblem(code);
    if (problem) return { message: problem, error: true };
    await updateSettings(session.shop, { coupon: code }, { type: "merchant", id: session.shop });
    await billingEvent({ shop: session.shop, type: "coupon", detail: `Applied code ${code}`, actor: "merchant" });
    return { message: `Code ${code} applied` };
  }
  const plan = String(form.get("plan")) as PlanName;
  if (plan !== "Basic" && plan !== "Standard" && plan !== "Business") return { message: "Unknown plan" };
  const catalog = await getPlanCatalog();
  const offer = await offerFor(session.shop, plan, { catalog });
  // A 100% discount: nothing to charge, so the plan starts straight away.
  if (offer.price < 0.5) {
    await grantPlan(session.shop, plan, catalog[plan].days);
    await billingEvent({ shop: session.shop, type: "purchase", plan, amount: 0, detail: `Free with ${offer.label ?? "discount"}`, actor: "merchant" });
    if (offer.coupon) await db.coupon.updateMany({ where: { code: offer.coupon }, data: { uses: { increment: 1 } } });
    return { message: `${plan} plan is on` };
  }
  // Remember the offered price, so the purchase is recorded at what the merchant actually paid.
  await db.planQuote.create({ data: { shop: session.shop, plan, basePrice: offer.base, amount: offer.price, source: offer.source, coupon: offer.coupon } });
  return billing.request({ plan, isTest, amount: offer.price });
};

export default function Plan() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const busy = f.state !== "idle";

  const c = useFetcher<typeof action>();
  const [code, setCode] = useState("");

  useEffect(() => {
    if (f.state === "idle" && f.data && "message" in f.data) toast(String(f.data.message));
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (c.state === "idle" && c.data && "message" in c.data) toast(String(c.data.message), "error" in c.data);
  }, [c.state, c.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = d.devStore
    ? "Development store: every feature is unlocked for testing."
    : d.override
      ? `${d.plan} plan, set by our support team.`
      : d.active
        ? `${d.plan} plan${d.endsAt ? ` · until ${new Date(d.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : ""}`
        : `Your ${d.plan} plan ended${d.endsAt ? ` on ${new Date(d.endsAt).toLocaleDateString()}` : ""}. Messages are paused until you choose a plan.`;
  const usedPct = d.limit ? (d.used / d.limit) * 100 : null;

  return (
    <s-page heading={t("Plan")} inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      {d.need && <s-banner tone="info" heading={`${d.need.label} needs the ${d.need.plan} plan`}>Choose a plan below to turn it on.</s-banner>}
      {d.sale && <s-banner tone="success" heading={d.sale.label}>{d.sale.until ? `Until ${new Date(d.sale.until).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. ` : ""}The discount is applied when you choose a plan.</s-banner>}

      <Mfs>
        <Kpis three>
          <Kpi hero label="Current plan" value={d.devStore ? "Development" : d.plan} detail={status} />
          <Kpi label="Messages this period" value={d.limit ? `${d.used.toLocaleString()} / ${d.limit.toLocaleString()}` : d.used.toLocaleString()}
            meter={usedPct ?? undefined} detail={d.limit ? `${Math.max(0, d.limit - d.used).toLocaleString()} left` : "Unlimited (fair use)"} />
          <Kpi label="Team inbox seats" value={d.seatLimit === null ? `${d.seats.length} used` : `${d.seats.length} / ${d.seatLimit}`} detail={d.seatLimit === null ? "Unlimited seats" : "Taken when a staff member first replies"} />
        </Kpis>

        <div className="plans">
          {PLANS.map((p, i) => {
            const info = d.catalog[p];
            const offer = d.offers[p];
            const prev = i ? PLANS[i - 1] : null;
            const added = info.features.filter((x) => !prev || !d.catalog[prev].features.includes(x));
            const current = p === d.plan && d.active && !d.devStore;
            return (
              <div key={p} className={`plan${current ? " on" : p === "Standard" ? " pop" : ""}`}>
                <div className="between">
                  <span className="t">{p}</span>
                  {current ? <Badge tone="yes">Current</Badge> : p === "Standard" ? <Badge tone="brand">Most popular</Badge> : null}
                </div>
                <div>
                  <div className="price">
                    {offer.percent > 0 && <s style={{ fontSize: "0.6em", opacity: 0.55, marginInlineEnd: 6 }}>${info.price}</s>}
                    {info.price ? `$${offer.price}` : "Free"}<small>{info.price ? ` / ${durationLabel(info.days)}` : ` for ${durationLabel(info.days)}`}</small>
                  </div>
                  <div className="small faint">{offer.percent > 0 ? offer.label : info.price ? "One-time charge, no auto-renewal" : "No card needed"}</div>
                </div>
                <div className="small" style={{ fontWeight: 600 }}>
                  {info.messages === null ? "Unlimited messages (fair use)" : `${info.messages.toLocaleString()} messages`}
                </div>
                <div className="ticks">
                  {prev ? <div style={{ fontWeight: 500 }}>Everything in {prev}</div> : INCLUDED_EVERYWHERE.map((x) => <div key={x}>{x}</div>)}
                  {added.map((x) => <div key={x}>{FEATURE_LABEL[x]}</div>)}
                  <div>{info.seats === null ? "Unlimited inbox seats" : `${info.seats} inbox seat${info.seats > 1 ? "s" : ""}`}</div>
                  <div>{info.support}</div>
                </div>
                {current || p === "Free" ? (
                  <s-button disabled>{current ? "Your plan" : "Included on install"}</s-button>
                ) : (
                  <s-button variant={p === "Standard" ? "primary" : "secondary"} loading={busy}
                    onClick={() => f.submit({ plan: p }, { method: "post" })}>{`Choose ${p}`}</s-button>
                )}
              </div>
            );
          })}
        </div>

        <Card title="Discount code" sub={d.coupon ? (d.couponIssue ? `${d.coupon}: ${d.couponIssue}` : `${d.coupon} is applied to the prices above`) : "Have a code from us? Enter it here."}>
          <div style={{ padding: "0 20px 16px" }}>
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field label="Code" value={code} placeholder={d.coupon ?? "e.g. LAUNCH20"} onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
              <s-button loading={c.state !== "idle"} disabled={!code.trim()} onClick={() => { c.submit({ intent: "coupon", code }, { method: "post" }); setCode(""); }}>Apply</s-button>
              {d.coupon && <s-button variant="tertiary" onClick={() => c.submit({ intent: "coupon", code: "" }, { method: "post" })}>Remove</s-button>}
            </s-stack>
          </div>
        </Card>

        {d.grants.length > 0 && <p className="small faint">Also switched on for your store by our team: {d.grants.map((g) => FEATURE_LABEL[g]).join(", ")}.</p>}

        {d.seatLimit !== null && d.seats.length > 0 && (
          <Card title="Team inbox seats" sub={`${d.seats.length} of ${d.seatLimit} in use`}>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Staff member</th><th>Since</th><th className="r" /></tr></thead>
                <tbody>
                  {d.seats.map((x) => (
                    <tr key={x.staff}>
                      <td>{x.staff}</td>
                      <td className="faint">{new Date(x.since).toLocaleDateString()}</td>
                      <td className="r"><s-button variant="tertiary" onClick={() => f.submit({ intent: "seat", staff: x.staff }, { method: "post" })}>Free seat</s-button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <p className="small faint">Plans are paid through Shopify and appear on your Shopify bill. WhatsApp conversation fees are billed separately by Meta, based on template category and country.</p>
      </Mfs>
    </s-page>
  );
}
