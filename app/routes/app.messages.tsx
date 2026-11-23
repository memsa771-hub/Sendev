// The message log now lives in Settings → WhatsApp → Logs. Old links (and bookmarks) land there,
// keeping their filters where the names match.
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

const TYPE: Record<string, string> = { confirm: "cod", shipping: "shipping", cart: "cart", campaign: "campaign" };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { redirect } = await authenticate.admin(request);
  const old = new URL(request.url).searchParams;
  const next = new URLSearchParams({ view: "messages" });
  if (old.get("status")) next.set("status", old.get("status")!);
  if (old.get("type") && TYPE[old.get("type")!]) next.set("type", TYPE[old.get("type")!]);
  if (old.get("q")) next.set(/^#?\d+$/.test(old.get("q")!) ? "order" : "receiver", old.get("q")!);
  throw redirect(`/app/settings/logs?${next}`);
};
