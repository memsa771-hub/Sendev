import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { audit, requireOps } from "../ops.server";
import { getCatalog, getConfig, setConfig, type CatalogKey } from "../lib/core/platform.server";
import { PageHead } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  return {
    role,
    catalog_retries: (await getCatalog("catalog_retries")).join(", "),
    catalog_wait: (await getCatalog("catalog_wait")).join(", "),
    catalog_cart_hours: (await getCatalog("catalog_cart_hours")).join(", "),
    catalog_rule_hours: (await getCatalog("catalog_rule_hours")).join(", "),
    retention_days: await getConfig("retention_days", "90"),
    reserve_capacity: await getConfig("reserve_capacity", "off"),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true);
  const form = await request.formData();
  for (const key of ["catalog_retries", "catalog_wait", "catalog_cart_hours", "catalog_rule_hours"] as CatalogKey[]) {
    const nums = String(form.get(key) ?? "").split(",").map((x) => Number(x.trim()));
    if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 720)) return { message: "Options must be whole numbers separated by commas." };
    if (key === "catalog_cart_hours" && nums.length !== 3) return { message: "Cart delays need exactly three values." };
    await setConfig(key, JSON.stringify(nums));
  }
  const days = Number(form.get("retention_days"));
  if (!Number.isInteger(days) || days < 7 || days > 90) return { message: "Message content can be kept for 7 to 90 days (the privacy policy promises 90 at most)." };
  await setConfig("retention_days", String(days));
  await setConfig("reserve_capacity", form.get("reserve_capacity") === "on" ? "on" : "off");
  await audit(actor, "platform_config", null, `retention ${days}d`);
  return { message: "Saved. Shops without their own override use these immediately." };
};

export default function OpsConfig() {
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = d.role !== "full";
  return (
    <>
      <PageHead title="Platform configuration" lede="Defaults for every shop. Use a shop's own page for a one-shop change." />
      {f.data && <div className="toast-ok">{f.data.message}</div>}
      <f.Form method="post" className="card pad stack" style={{ gap: 14, maxWidth: 560 }}>
        <label className="field"><span className="label">Reminder count options</span><input className="input" name="catalog_retries" defaultValue={d.catalog_retries} disabled={ro} /></label>
        <label className="field"><span className="label">Reminder wait options (hours)</span><input className="input" name="catalog_wait" defaultValue={d.catalog_wait} disabled={ro} /></label>
        <label className="field"><span className="label">Cart recovery default delays (three values, hours)</span><input className="input" name="catalog_cart_hours" defaultValue={d.catalog_cart_hours} disabled={ro} /></label>
        <label className="field"><span className="label">Automation rule wait options (hours, 0 = right away)</span><input className="input" name="catalog_rule_hours" defaultValue={d.catalog_rule_hours} disabled={ro} /></label>
        <label className="field"><span className="label">Keep message content for (days)</span><input className="input" name="retention_days" type="number" min={7} max={90} defaultValue={d.retention_days} disabled={ro} /></label>
        <label className="row"><input type="checkbox" name="reserve_capacity" defaultChecked={d.reserve_capacity === "on"} disabled={ro} /><span>Reserve sending capacity for orders and shipping updates during campaigns</span></label>
        <button className="btn primary" disabled={ro}>Save</button>
      </f.Form>
    </>
  );
}
