import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { activatePurchase, planStatus } from "../whatsapp/plans.server";
import { FEATURE_LABEL, INCLUDED_EVERYWHERE, PLANS, PLAN_FEATURES, PLAN_INFO, durationLabel, minimumPlan, type Feature } from "../whatsapp/plans";
import { useT, useToast } from "../components/admin";
import { Badge, Card, Kpi, Kpis, Mfs } from "../components/mfs";

const isTest = process.env.NODE_ENV !== "production";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  // Picks up a purchase approved on Shopify's payment page.
  const check = await billing.check({ isTest });
  for (const p of check.oneTimePurchases) await activatePurchase(session.shop, p);
  const [st, seats] = await Promise.all([planStatus(session.shop), db.inboxSeat.findMany({ where: { shop: session.shop }, orderBy: { createdAt: "asc" } })]);
  const need = new URL(request.url).searchParams.get("need") as Feature | null;
  return {
    plan: st.plan,
    active: st.active,
    endsAt: st.endsAt?.toISOString() ?? null,
    used: st.used,
    limit: st.limit,
    seatLimit: st.seats,
    devStore: st.devStore && !st.override,
    override: st.override,
    seats: seats.map((x) => ({ staff: x.staff, since: x.createdAt.toISOString() })),
    need: need && need in FEATURE_LABEL ? { label: FEATURE_LABEL[need], plan: minimumPlan(need) } : null,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "seat") {
    await db.inboxSeat.deleteMany({ where: { shop: session.shop, staff: String(form.get("staff")) } });
    return { message: "Seat freed" };
  }
  const plan = String(form.get("plan"));
  if (plan !== "Basic" && plan !== "Standard" && plan !== "Business") return { message: "Unknown plan" };
  return billing.request({ plan, isTest });
};

export default function Plan() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const busy = f.state !== "idle";

  useEffect(() => {
    if (f.state === "idle" && f.data && "message" in f.data) toast(String(f.data.message));
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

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

      <Mfs>
        <Kpis three>
          <Kpi hero label="Current plan" value={d.devStore ? "Development" : d.plan} detail={status} />
          <Kpi label="Messages this period" value={d.limit ? `${d.used.toLocaleString()} / ${d.limit.toLocaleString()}` : d.used.toLocaleString()}
            meter={usedPct ?? undefined} detail={d.limit ? `${Math.max(0, d.limit - d.used).toLocaleString()} left` : "Unlimited (fair use)"} />
          <Kpi label="Team inbox seats" value={d.seatLimit === null ? `${d.seats.length} used` : `${d.seats.length} / ${d.seatLimit}`} detail={d.seatLimit === null ? "Unlimited seats" : "Taken when a staff member first replies"} />
        </Kpis>

        <div className="plans">
          {PLANS.map((p, i) => {
            const info = PLAN_INFO[p];
            const prev = i ? PLANS[i - 1] : null;
            const added = PLAN_FEATURES[p].filter((x) => !prev || !PLAN_FEATURES[prev].includes(x));
            const current = p === d.plan && d.active && !d.devStore;
            return (
              <div key={p} className={`plan${current ? " on" : p === "Standard" ? " pop" : ""}`}>
                <div className="between">
                  <span className="t">{p}</span>
                  {current ? <Badge tone="yes">Current</Badge> : p === "Standard" ? <Badge tone="brand">Most popular</Badge> : null}
                </div>
                <div>
                  <div className="price">{info.price ? `$${info.price}` : "Free"}<small>{info.price ? ` / ${durationLabel(info.days)}` : ` for ${durationLabel(info.days)}`}</small></div>
                  <div className="small faint">{info.price ? "One-time charge, no auto-renewal" : "No card needed"}</div>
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
