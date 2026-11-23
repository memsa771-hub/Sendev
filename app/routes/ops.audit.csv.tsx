// Audit log as CSV, with the same filters as the page.
import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { auditWhere, requireOps } from "../ops.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireOps(request);
  const rows = await db.auditLog.findMany({ where: auditWhere(new URL(request.url).searchParams), orderBy: { createdAt: "desc" }, take: 50_000 });
  // Quote every value, and stop spreadsheet formulas from running.
  const q = (v: string | null) => `"${(v ?? "").replace(/^[=@+-]/, "'$&").replace(/"/g, '""')}"`;
  const body = [["time", "who", "action", "shop", "detail"].join(","), ...rows.map((r) => [r.createdAt.toISOString(), r.actor, r.action, r.shop, r.detail].map(q).join(","))].join("\r\n");
  return new Response(body, { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="ops-audit-log.csv"' } });
};
