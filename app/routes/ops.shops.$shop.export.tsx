// Downloads for one shop: full data (JSON), a stored export with ?id=, or ?format=consent / ?format=audit as CSV.
import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";

/** Bulk tenant exports can be downloaded for 7 days, then they expire (spec: tenant_data_exports.expires_at). */
const EXPORT_DAYS = 7;

const csv = (rows: (string | number | null | undefined)[][]) =>
  rows.map((r) => r.map((v) => {
    const s = String(v ?? "");
    // Quote, and stop spreadsheet formulas from running (a phone number like +92300… stays as it is).
    return `"${(/^[=@\t\r]|^[+-](?![\d\s]*$)/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  // Full shop data includes customer names and phones: full-access admins only.
  const { actor } = await requireOps(request, true);
  const shop = params.shop!;
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const format = url.searchParams.get("format");
  const file = (body: string, type: string, name: string) =>
    new Response(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"` } });

  if (format === "consent") {
    const rows = await db.consentLog.findMany({ where: { shop }, orderBy: { createdAt: "asc" } });
    await audit(actor, "data_export", shop, "opt-in records (CSV)");
    return file(csv([["time", "phone", "event", "source", "channel", "customer", "order", "wording shown", "page"],
      ...rows.map((r) => [r.createdAt.toISOString(), `+${r.phone}`, r.event, r.source, r.channel, r.customerId, r.orderId, r.copyShown, r.sourceUrl])]), "text/csv", `${shop}-opt-ins.csv`);
  }
  if (format === "audit") {
    const [ops, settings] = await Promise.all([
      db.auditLog.findMany({ where: { shop }, orderBy: { createdAt: "asc" } }),
      db.settingsAudit.findMany({ where: { shop }, orderBy: { createdAt: "asc" } }),
    ]);
    await audit(actor, "data_export", shop, "audit trail (CSV)");
    const all = [
      ...ops.map((a) => [a.createdAt.toISOString(), "ops", a.actor, a.action, "", "", a.detail]),
      ...settings.map((c) => [c.createdAt.toISOString(), c.actorType, c.actor ?? "", "setting changed", c.key, `${c.oldValue ?? ""} → ${c.newValue ?? ""}`, ""]),
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return file(csv([["time", "by", "who", "action", "setting", "change", "detail"], ...all]), "text/csv", `${shop}-audit.csv`);
  }

  let body: string;
  if (id) {
    const x = await db.dataExport.findFirst({ where: { id, shop } });
    if (!x) throw new Response("Not found", { status: 404 });
    if (x.kind === "bulk_tenants" && Date.now() - x.createdAt.getTime() > EXPORT_DAYS * 86_400_000) throw new Response("This export has expired. Create a new one.", { status: 410 });
    body = x.payload;
  } else {
    const [settings, messages, consent, campaigns, changes] = await Promise.all([
      db.shopSettings.findUnique({ where: { shop } }),
      db.message.findMany({ where: { shop } }),
      db.consentLog.findMany({ where: { shop } }),
      db.campaign.findMany({ where: { shop } }),
      db.settingsAudit.findMany({ where: { shop } }),
    ]);
    body = JSON.stringify({ shop, exportedAt: new Date().toISOString(), settings, messages, consent, campaigns, changes }, null, 1);
  }
  await audit(actor, "data_export", shop, id ?? "full");
  return file(body, "application/json", `${shop}-${id ? "request" : "export"}.json`);
};
