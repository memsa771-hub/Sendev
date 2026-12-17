// Which of the app's own (built-in) templates to send. They are submitted to Meta from the admin panel
// (Ops → Templates → App templates); merchants only pick a wording style. Custom templates live in the
// template library (library.server.ts).
import { GRAPH_VERSION, getConnection, type Connection } from "./config.server";
import { approvedTemplateNames, clearApprovedCache } from "./metaTemplates";
import { getSettings } from "../core/settings.server";
import { TEMPLATES, type TemplateKey } from "./templates";
import { onLibraryStatus } from "./library.server";

// Built-in templates renamed on Meta (new buttons need a new name). Until Meta approves the new
// name, the old approved one keeps sending; its buttons carry the same confirm/cancel/agent actions.
const PREVIOUS_NAME: Record<string, string> = {
  cod_confirm_order: "cod_order_verification",
  cod_confirm_order_professional: "cod_order_verification_professional",
  cod_confirm_order_concise: "cod_order_verification_concise",
};

/** The app's own messages a merchant's customers can get. */
export const APP_MESSAGES: TemplateKey[] = ["order_confirmation", "cod_order_verification", "order_shipped", "cart_reminder", "cart_reminder_discount", "review_request", "follow_up"];

/** The built-in name, or its previous name while the new one isn't approved yet. */
async function builtIn(conn: Connection, name: string, language: string) {
  const previous = PREVIOUS_NAME[name];
  if (!previous) return { name, language };
  const approved = await approvedTemplateNames({ ...conn, version: GRAPH_VERSION }).catch(() => null);
  return { name: approved && !approved.has(name) && approved.has(previous) ? previous : name, language };
}

/** The Meta template to send for an app message, in the store's chosen wording style. */
export async function resolveTemplate(shop: string, key: TemplateKey): Promise<{ name: string; language: string }> {
  const { messageStyle } = await getSettings(shop);
  // Message style picks the wording variant for confirmation and COD messages.
  if ((key === "order_confirmation" || key === "cod_order_verification") && messageStyle !== "friendly") {
    key = `${key}_${messageStyle}` as TemplateKey;
  }
  const t = TEMPLATES[key];
  const conn = await getConnection(shop);
  return conn ? builtIn(conn, t.name, t.language) : { name: t.name, language: t.language };
}

/** Meta webhook "message_template_status_update": library templates keep their status; app ones are read live. */
export async function onTemplateStatus(wabaId: string, name: string, language: string, status: string, reason?: string | null) {
  if (!wabaId) return;
  clearApprovedCache(wabaId);
  await onLibraryStatus(wabaId, name, language, status, reason);
}
