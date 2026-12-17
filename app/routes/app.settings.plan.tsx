import { useEffect, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { testCharges, activateFree, activatePurchase, planStatus } from "../lib/billing/plans.server";
import { FEATURES, FEATURE_LABEL, INCLUDED_EVERYWHERE, PLANS, aiQuestions, usd, durationLabel, type Feature, type PlanName } from "../lib/billing/plans";
import { billingEvent, couponProblem, getPlanCatalog, getSale, normalizeCode, offerFor, usedCode } from "../lib/billing/pricing.server";
import { updateSettings } from "../lib/core/settings.server";
import { useT, useToast } from "../components/admin";
import { guarded } from "../components/live";
import type { ReactNode } from "react";
import { Badge, Card, Kpi, Kpis, Mfs, PageHead } from "../components/mfs";
import { dayLabel } from "../components/ui";


// One line under each feature in the comparison table.
const FEATURE_DETAIL: Record<Feature, string> = {
  cart: "Up to 3 WhatsApp reminders with discount codes",
  automations: "Reminders to COD customers who don't reply, VIP tags, your own rules",
  selfservice: "Customers do it themselves inside WhatsApp",
  campaigns: "Send to Shopify customer segments who signed up for offers",
  audit: "Proof of WhatsApp marketing consent",
  analytics: "WhatsApp, COD, sales, customers and products",
  ai: "A short weekly report sent to your phone",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  // Picks up a purchase approved on Shopify's payment page.
  const check = await billing.check({ isTest: await testCharges(session.shop) });
  for (const p of check.oneTimePurchases) await activatePurchase(session.shop, p);
  const [catalog, sale, s] = await Promise.all([
    getPlanCatalog(),
    getSale(),
    db.shopSettings.findUnique({ where: { shop: session.shop }, select: { discountPct: true, discountUntil: true, coupon: true } }),
  ]);
  const [st, seats] = await Promise.all([planStatus(session.shop, catalog), db.inboxSeat.findMany({ where: { shop: session.shop }, orderBy: { createdAt: "asc" } })]);
  const need = new URL(request.url).searchParams.get("need") as Feature | null;
  const offers = Object.fromEntries(await Promise.all(PLANS.map(async (p) => [p, await offerFor(session.shop, p, { catalog, sale, settings: s ?? undefined })])));
  const couponIssue = s?.coupon ? await couponProblem(s.coupon, undefined, session.shop) : null;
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
    // On a development store everything is unlocked; a plan bought as a test still shows as the current one.
    devStore: st.devStore,
    unlocked: st.source === "dev",
    override: st.override,
    seats: seats.map((x) => ({ staff: x.staff, since: x.createdAt.toISOString() })),
    grants: st.grants,
    need: need && need in FEATURE_LABEL ? { key: need, label: FEATURE_LABEL[need], plan: PLANS.find((p) => catalog[p].features.includes(need)) ?? PLANS[PLANS.length - 1] } : null,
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
    const problem = await couponProblem(code, undefined, session.shop);
    if (problem) return { message: problem, error: true };
    await updateSettings(session.shop, { coupon: code }, { type: "merchant", id: session.shop });
    await billingEvent({ shop: session.shop, type: "coupon", detail: `Applied code ${code}`, actor: "merchant" });
    return { message: `Code ${code} applied` };
  }
  const chosen = String(form.get("plan")) as PlanName;
  // The first plan is the free trial; every other plan in the catalog can be bought.
  if (!PLANS.includes(chosen) || chosen === PLANS[0]) return { message: "Unknown plan", error: true };
  const plan = chosen as Exclude<PlanName, "Free">;
  const st = await planStatus(session.shop);
  if (st.override && PLANS.indexOf(plan) <= PLANS.indexOf(st.plan)) return { message: `Your store already has the ${st.plan} plan from our support team, so there's nothing to buy.`, error: true };
  const catalog = await getPlanCatalog();
  const offer = await offerFor(session.shop, plan, { catalog });
  // A 100% discount: nothing to charge, so the plan starts straight away.
  if (offer.price < 0.5) {
    if (offer.coupon) {
      // Claim one use atomically (never past maxUses, even with two clicks at once), and use the code up
      // for this store, so a free code can't be applied again for endless free periods.
      const claimed = await db.$executeRaw`UPDATE "Coupon" SET "uses" = "uses" + 1 WHERE "code" = ${offer.coupon} AND ("maxUses" IS NULL OR "uses" < "maxUses")`;
      await updateSettings(session.shop, { coupon: null }, { type: "merchant", id: session.shop });
      if (claimed !== 1) return { message: "This code has been used up.", error: true };
      await billingEvent({ shop: session.shop, type: "coupon", detail: usedCode(offer.coupon), actor: "merchant" });
    }
    await activateFree(session.shop, plan, catalog[plan].days);
    await billingEvent({ shop: session.shop, type: "purchase", plan, amount: 0, detail: `Free with ${offer.label ?? "discount"}`, actor: "merchant" });
    return { message: `${plan} plan is on` };
  }
  // Remember the offered price, so the purchase is recorded at what the merchant actually paid.
  await db.planQuote.create({ data: { shop: session.shop, plan, basePrice: offer.base, amount: offer.price, source: offer.source, coupon: offer.coupon } });
  return billing.request({ plan, isTest: await testCharges(session.shop), amount: offer.price });
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

export default function Plan() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const busy = f.state !== "idle";
  const [pick, setPick] = useState<PlanName | null>(null); // plan waiting for a yes in the "change plan" window
  const buy = (p: PlanName) => f.submit({ plan: p }, { method: "post" });

  const c = useFetcher<typeof action>();
  const [code, setCode] = useState("");

  useEffect(() => {
    if (f.state === "idle" && f.data && "message" in f.data) toast(String(f.data.message), "error" in f.data);
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (c.state === "idle" && c.data && "message" in c.data) {
      toast(String(c.data.message), "error" in c.data);
      // Keep a rejected code in the field so a typo can be fixed; clear it once it's applied.
      if (!("error" in c.data)) setCode("");
    }
  }, [c.state, c.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = d.unlocked
    ? "Development store: every feature is unlocked for testing"
    : d.override
      ? `${d.plan} plan, set by our support team`
      : d.active
        ? `${d.plan} plan${d.endsAt ? ` · until ${dayLabel(d.endsAt, true)}` : ""}`
        : `Your ${d.plan} plan ended${d.endsAt ? ` on ${dayLabel(d.endsAt, true)}` : ""}. Messages are paused until you choose a plan.`;
  const usedPct = d.limit ? (d.used / d.limit) * 100 : null;
  const col = (p: PlanName) => (p === d.plan && d.active && !d.unlocked ? "on" : p === "Standard" ? "pop" : "");
  const Row = ({ label, detail, cells, hot }: { label: string; detail?: string; cells: (string | boolean)[]; hot?: boolean }) => (
    <tr className={hot ? "hot" : ""}>
      <td className="lead"><div>{label}</div>{detail && <div className="faint small">{detail}</div>}</td>
      {cells.map((c, i) => (
        <td key={PLANS[i]} className={col(PLANS[i])}>{cell(c)}</td>
      ))}
    </tr>
  );

  return (
    <s-page heading={t("Plan & billing")} inlineSize="large">
      <PageHead icon="card" title={"Plan & billing"} sub={"Your plan, messages used this period, and billing."} back="/app/settings" />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      {d.need && <s-banner tone="info" heading={`Available from the ${d.need.plan} plan: ${d.need.label}`}>It is highlighted in the table below.</s-banner>}
      {d.sale && <s-banner tone="success" heading={d.sale.label}>{d.sale.until ? `Until ${dayLabel(d.sale.until)}. ` : ""}The discount is applied when you choose a plan.</s-banner>}

      <Mfs>
        <Kpis three>
          <Kpi hero label="Current plan" value={d.unlocked ? "Development" : d.plan} detail={d.devStore && !d.unlocked ? `${status}. Development store: every feature stays unlocked.` : status} />
          <Kpi label="Messages this period" value={d.limit ? `${d.used.toLocaleString()} / ${d.limit.toLocaleString()}` : d.used.toLocaleString()}
            meter={usedPct ?? undefined} detail={d.limit ? `${Math.max(0, d.limit - d.used).toLocaleString()} left` : "Unlimited (fair use)"} />
          <Kpi label="Team inbox seats" value={d.seatLimit === null ? `${d.seats.length} used` : `${d.seats.length} / ${d.seatLimit}`} detail={d.seatLimit === null ? "Unlimited seats" : "Taken when a staff member first replies"} />
        </Kpis>

        <div className="ptbl-wrap">
          <table className="ptbl">
            <thead>
              <tr>
                <th className="lead">
                  <div className="note">Prices in US dollars. Each plan is a one-time charge on your Shopify bill and doesn&apos;t renew by itself.</div>
                </th>
                {PLANS.map((p) => {
                  const info = d.catalog[p];
                  const offer = d.offers[p];
                  const current = p === d.plan && d.active && !d.unlocked;
                  // A plan from support has no end: only a bigger plan is worth buying on top of it.
                  const covered = d.override && PLANS.indexOf(p) <= PLANS.indexOf(d.plan);
                  // Leaving a plan that still has paid days asks first, because they don't carry over.
                  const loses = d.active && !d.unlocked && !d.override && d.plan !== "Free" && p !== d.plan;
                  return (
                    <th key={p} className={col(p)}>
                      <div className="name">
                        {p}
                        {current ? <Badge tone="yes">Current</Badge> : p === "Standard" ? <Badge tone="brand">Popular</Badge> : null}
                      </div>
                      <div className="price">
                        {offer.percent > 0 && <s>{usd(info.price)}</s>}
                        {info.price ? usd(offer.price) : "Free"}
                      </div>
                      <div className="per">{info.price ? `for ${durationLabel(info.days)}` : `for ${durationLabel(info.days)}, no card needed`}</div>
                      {offer.percent > 0 && <div className="per off">{offer.label}</div>}
                      {p === "Free" || covered ? (
                        <s-button disabled>{current ? "Your plan" : p === "Free" ? "Starts on install" : "Included"}</s-button>
                      ) : loses ? (
                        <s-button variant={p === "Standard" || p === d.need?.plan ? "primary" : "secondary"} loading={busy && pick === p}
                          commandFor="change-plan" command="--show" onClick={() => setPick(p)}>{`Choose ${p}`}</s-button>
                      ) : (
                        <s-button variant={p === "Standard" || p === d.need?.plan ? "primary" : "secondary"} loading={busy}
                          onClick={() => buy(p)}>{current ? "Renew now" : `Choose ${p}`}</s-button>
                      )}
                      {current && !covered && p !== "Free" && <div className="per">{`Adds ${durationLabel(info.days)}${info.messages === null ? "" : ` and ${info.messages.toLocaleString()} messages`} to what you have left`}</div>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr className="group"><td colSpan={5}>Limits</td></tr>
              <Row label="WhatsApp messages" cells={PLANS.map((p) => (d.catalog[p].messages === null ? "Unlimited (fair use)" : d.catalog[p].messages!.toLocaleString()))} />
              <Row label="Plan length" cells={PLANS.map((p) => durationLabel(d.catalog[p].days))} />
              <Row label="Team inbox seats" cells={PLANS.map((p) => (d.catalog[p].seats === null ? "Unlimited" : String(d.catalog[p].seats)))} />
              <Row label="AI Command" cells={PLANS.map((p) => { const t = d.catalog[p].aiTokens; return t === null ? "Unlimited" : `About ${aiQuestions(t).toLocaleString()} questions a month`; })} />
              <Row label="Support" cells={PLANS.map((p) => d.catalog[p].support)} />
              <tr className="group"><td colSpan={5}>Features</td></tr>
              <Row label="Order confirmation, COD buttons, shipping updates, Inbox" detail="Everything listed under the table" cells={PLANS.map(() => true)} />
              {FEATURES.map((ft) => (
                <Row key={ft} label={FEATURE_LABEL[ft]} detail={FEATURE_DETAIL[ft]} hot={d.need?.key === ft}
                  cells={PLANS.map((p) => d.catalog[p].features.includes(ft))} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="small faint">Every plan includes: {INCLUDED_EVERYWHERE.join(" · ")}.</p>

        <Card title="Discount code" sub={d.coupon ? (d.couponIssue ? `${d.coupon}: ${d.couponIssue}` : `${d.coupon} is applied to the prices above`) : "Have a code from us? Enter it here."}>
          <div style={{ padding: "0 20px 16px" }}>
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field label="Code" value={code} placeholder={d.coupon ?? "e.g. LAUNCH20"} onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
              <s-button loading={c.state !== "idle"} disabled={!code.trim()} onClick={() => c.submit({ intent: "coupon", code }, { method: "post" })}>Apply</s-button>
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
                      <td className="faint">{dayLabel(x.since, true)}</td>
                      <td className="r"><s-button variant="tertiary" onClick={() => f.submit({ intent: "seat", staff: x.staff }, { method: "post" })}>Free seat</s-button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <s-modal id="change-plan" heading={`Change to ${pick ?? ""}?`}>
          <s-paragraph>
            {`Your ${d.plan} plan still runs${d.endsAt ? ` until ${dayLabel(d.endsAt, true)}` : ""}${d.limit ? ` with ${Math.max(0, d.limit - d.used).toLocaleString()} messages left` : ""}. ${pick ?? "The new plan"} starts today${pick ? ` and lasts ${durationLabel(d.catalog[pick].days)}` : ""}; what is left of ${d.plan} is not carried over or refunded.`}
          </s-paragraph>
          <s-button slot="primary-action" variant="primary" commandFor="change-plan" command="--hide" onClick={() => pick && buy(pick)}>{`Continue with ${pick ?? ""}`}</s-button>
          <s-button slot="secondary-actions" commandFor="change-plan" command="--hide">{`Keep ${d.plan}`}</s-button>
        </s-modal>

        <p className="small faint">Plans are paid through Shopify and appear on your Shopify bill. WhatsApp conversation fees are billed separately by Meta, based on template category and country.</p>
      </Mfs>
    </s-page>
  );
}

function cell(c: string | boolean): ReactNode {
  if (c === true) return <span className="yes" aria-label="Included">✓</span>;
  if (c === false) return <span className="no" aria-label="Not included">—</span>;
  return c;
}
