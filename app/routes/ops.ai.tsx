// Ops → AI usage: how much of each shop's monthly AI Command allowance is used, and what the platform's
// Claude key costs us. Shops using their own AI key are shown too, but their usage isn't counted or paid by us.
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useSearchParams } from "react-router";
import db from "../db.server";
import { requireOps } from "../ops.server";
import { aiAllowance } from "../lib/ai/ai.server";
import { aiCostUsd, modelFor } from "../lib/ai/aiProviders.server";
import { planStatus } from "../lib/billing/plans.server";
import { Badge, PageHead, num } from "../components/ui";

const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
const usd = (n: number) => `$${n.toFixed(n < 10 ? 2 : 0)}`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request, false, true);
  // ?month=YYYY-MM to look back; default this month.
  const q = new URL(request.url).searchParams.get("month");
  const now = new Date();
  const [y, m] = q && /^\d{4}-\d{2}$/.test(q) ? [Number(q.slice(0, 4)), Number(q.slice(5)) - 1] : [now.getUTCFullYear(), now.getUTCMonth()];
  const from = monthStart(y, m);
  const to = monthStart(y, m + 1);
  const current = from.getTime() === monthStart(now.getUTCFullYear(), now.getUTCMonth()).getTime();

  const [rows, wallets, shops] = await Promise.all([
    db.aiLog.groupBy({
      by: ["shop", "fundedBy", "model"], where: { createdAt: { gte: from, lt: to } },
      _sum: { tokens: true, inputTokens: true, outputTokens: true }, _count: true,
    }),
    db.aiWallet.findMany({ where: { apiKeyEnc: { not: null } }, select: { shop: true, provider: true } }),
    db.shopSettings.findMany({ select: { shop: true } }),
  ]);

  type Line = { shop: string; questions: number; tokens: number; cost: number; ownQuestions: number; ownTokens: number };
  const by = new Map<string, Line>();
  const line = (shop: string) => by.get(shop) ?? by.set(shop, { shop, questions: 0, tokens: 0, cost: 0, ownQuestions: 0, ownTokens: 0 }).get(shop)!;
  for (const r of rows) {
    const l = line(r.shop);
    if (r.fundedBy === "platform_credit") {
      l.questions += r._count;
      l.tokens += r._sum.tokens ?? 0;
      l.cost += aiCostUsd(r.model, r._sum.inputTokens ?? 0, r._sum.outputTokens ?? 0);
    } else {
      l.ownQuestions += r._count;
      l.ownTokens += r._sum.tokens ?? 0;
    }
  }
  for (const s of shops) line(s.shop);
  const own = new Map(wallets.map((w) => [w.shop, w.provider]));

  const list = await Promise.all([...by.values()].map(async (l) => {
    const [plan, allowance] = await Promise.all([planStatus(l.shop), current ? aiAllowance(l.shop) : null]);
    return { ...l, plan: plan.plan, active: plan.active, limit: allowance?.limit ?? null, custom: allowance?.custom ?? false, ownKey: own.get(l.shop) ?? null };
  }));
  list.sort((a, b) => b.tokens - a.tokens || b.ownTokens - a.ownTokens || a.shop.localeCompare(b.shop));

  return {
    role, current, model: modelFor("anthropic"),
    month: `${y}-${String(m + 1).padStart(2, "0")}`,
    monthLabel: from.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    totals: {
      tokens: list.reduce((a, l) => a + l.tokens, 0),
      questions: list.reduce((a, l) => a + l.questions, 0),
      cost: list.reduce((a, l) => a + l.cost, 0),
      atLimit: list.filter((l) => l.limit !== null && l.limit > 0 && l.tokens >= l.limit).length,
      ownKeys: wallets.length,
    },
    rows: list,
  };
};

export default function OpsAi() {
  const d = useLoaderData<typeof loader>();
  const [, setParams] = useSearchParams();
  const shift = (n: number) => {
    const [y, m] = d.month.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    setParams({ month: `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}` });
  };
  return (
    <>
      <PageHead title="AI usage"
        lede={`AI Command on the platform's key (${d.model}). Each plan has a monthly token allowance (Plans & pricing); a shop's own allowance is set on its Plan & billing tab. Shops with their own AI key aren't limited or paid by us.`}
        actions={<div className="row" style={{ gap: 6 }}>
          <button className="btn sm ghost" onClick={() => shift(-1)}>← Previous</button>
          <span className="small" style={{ minWidth: 120, textAlign: "center" }}>{d.monthLabel}</span>
          <button className="btn sm ghost" disabled={d.current} onClick={() => shift(1)}>Next →</button>
        </div>} />

      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Cost to us · {d.monthLabel}</div><div className="kpi-v">{usd(d.totals.cost)}</div><div className="kpi-d">estimate from Anthropic list prices</div></div>
        <div className="kpi"><div className="kpi-l">Tokens</div><div className="kpi-v">{num(d.totals.tokens)}</div><div className="kpi-d">on the platform&apos;s key</div></div>
        <div className="kpi"><div className="kpi-l">Questions</div><div className="kpi-v">{num(d.totals.questions)}</div><div className="kpi-d">incl. weekly digests</div></div>
        <div className="kpi"><div className="kpi-l">At their limit</div><div className="kpi-v">{d.current ? d.totals.atLimit : "—"}</div><div className="kpi-d">{d.totals.ownKeys} shop(s) use their own key</div></div>
      </div>

      <div className="card">
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Shop</th><th>Plan</th><th className="r">Tokens used</th>{d.current && <th>Allowance</th>}<th className="r">Questions</th><th className="r">Cost to us</th><th>Own key</th></tr></thead>
          <tbody>{d.rows.map((r) => {
            const pct = r.limit ? Math.min(100, Math.round((r.tokens / r.limit) * 100)) : null;
            return (
              <tr key={r.shop}>
                <td><Link className="link" to={`/ops/shops/${encodeURIComponent(r.shop)}/billing`}>{r.shop.replace(".myshopify.com", "")}</Link></td>
                <td>{r.plan}{!r.active && <span className="small faint"> · ended</span>}</td>
                <td className="r num">{num(r.tokens)}</td>
                {d.current && (
                  <td>{r.limit === null ? <span className="small faint">unlimited</span> : r.limit === 0 ? <Badge>none</Badge> : (
                    <div className="row" style={{ gap: 8 }}>
                      <div className={`meter${pct! >= 100 ? " full" : pct! >= 80 ? " warn" : ""}`} style={{ width: 90 }}><span style={{ width: `${Math.max(2, pct!)}%` }} /></div>
                      <span className="small">{pct}% of {num(r.limit)}{r.custom ? " · custom" : ""}</span>
                    </div>
                  )}</td>
                )}
                <td className="r num">{num(r.questions)}</td>
                <td className="r num">{usd(r.cost)}</td>
                <td className="small">{r.ownKey ? <>{r.ownKey}{r.ownQuestions ? <span className="faint"> · {num(r.ownQuestions)} q, {num(r.ownTokens)} tokens</span> : null}</> : <span className="faint">—</span>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        {!d.rows.length && <div className="empty">No AI Command use this month.</div>}
      </div>
    </>
  );
}
