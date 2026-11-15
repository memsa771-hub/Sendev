// Downloads one shop's data as JSON, or a stored customer data request with ?id=.
import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { actor } = await requireOps(request);
  const shop = params.shop!;
  const id = new URL(request.url).searchParams.get("id");
  let body: string;
  if (id) {
    const x = await db.dataExport.findFirst({ where: { id, shop } });
    if (!x) throw new Response("Not found", { status: 404 });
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
  return new Response(body, {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${shop}-${id ? "request" : "export"}.json"` },
  });
};
