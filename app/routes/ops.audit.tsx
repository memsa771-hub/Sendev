import type { LoaderFunctionArgs } from "react-router";
import { Form, Link, useLoaderData, useSearchParams } from "react-router";
import db from "../db.server";
import { auditWhere, requireOps } from "../ops.server";
import { PageHead } from "../components/ui";

const PAGE = 100;

/** Append-only: nothing in the console edits or deletes audit rows. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireOps(request);
  const p = new URL(request.url).searchParams;
  const page = Math.max(1, Number(p.get("page")) || 1);
  const where = auditWhere(p);
  const [rows, total, actions] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.auditLog.count({ where }),
    db.auditLog.groupBy({ by: ["action"], orderBy: { action: "asc" } }),
  ]);
  return { rows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), total, page, pages: Math.max(1, Math.ceil(total / PAGE)), actions: actions.map((a) => a.action) };
};

export default function Audit() {
  const { rows, total, page, pages, actions } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const link = (extra: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(extra)) next.set(k, v);
    return `?${next.toString()}`;
  };
  return (
    <>
      <PageHead title="Audit log" lede="Every sign-in and change made in the Ops console. Entries can't be edited or deleted." />
      <div className="card">
        <Form method="get" className="row" style={{ padding: 16, gap: 10, flexWrap: "wrap" }}>
          <div className="t" style={{ marginInlineEnd: "auto" }}>{total.toLocaleString()} entries</div>
          <input className="input" name="who" defaultValue={params.get("who") ?? ""} placeholder="Who" style={{ width: 150 }} aria-label="Who" />
          <select className="select" name="action" defaultValue={params.get("action") ?? ""} style={{ width: 190 }} aria-label="Action">
            <option value="">Any action</option>{actions.map((a) => <option key={a}>{a}</option>)}
          </select>
          <input className="input" name="shop" defaultValue={params.get("shop") ?? ""} placeholder="Shop" style={{ width: 190 }} aria-label="Shop" />
          <input className="input" name="from" type="date" defaultValue={params.get("from") ?? ""} style={{ width: 150 }} aria-label="From" />
          <input className="input" name="to" type="date" defaultValue={params.get("to") ?? ""} style={{ width: 150 }} aria-label="To" />
          <button className="btn">Filter</button>
          <Link className="btn ghost" to="/ops/audit">Clear</Link>
          <a className="btn" href={`/ops/audit/csv?${new URLSearchParams([...params].filter(([k]) => k !== "page")).toString()}`}>Download CSV</a>
        </Form>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Shop</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td className="small faint">{new Date(r.createdAt).toLocaleString()}</td><td>{r.actor}</td><td className="mono small">{r.action}</td>
                <td className="mono small">{r.shop ? <Link className="link" to={`/ops/shops/${encodeURIComponent(r.shop)}`}>{r.shop}</Link> : ""}</td><td className="small">{r.detail ?? ""}</td></tr>
            ))}
          </tbody>
        </table></div>
        {!rows.length && <div className="empty">Nothing matches.</div>}
        {pages > 1 && (
          <div className="row" style={{ padding: 16, justifyContent: "space-between" }}>
            {page > 1 ? <Link className="btn sm" to={link({ page: String(page - 1) })}>Newer</Link> : <span />}
            <span className="small faint">Page {page} of {pages}</span>
            {page < pages ? <Link className="btn sm" to={link({ page: String(page + 1) })}>Older</Link> : <span />}
          </div>
        )}
      </div>
    </>
  );
}
