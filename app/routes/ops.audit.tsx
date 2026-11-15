import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import db from "../db.server";
import { requireOps } from "../ops.server";
import { PageHead } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireOps(request);
  const rows = await db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
  return { rows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
};

export default function Audit() {
  const { rows } = useLoaderData<typeof loader>();
  return (
    <>
      <PageHead title="Audit log" lede="Every sign-in and change made in the Ops console." />
      <div className="card">
        <table className="tbl">
          <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Shop</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td className="small faint">{new Date(r.createdAt).toLocaleString()}</td><td>{r.actor}</td><td className="mono small">{r.action}</td><td className="mono small">{r.shop ?? ""}</td><td className="small">{r.detail ?? ""}</td></tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">Nothing yet.</div>}
      </div>
    </>
  );
}
