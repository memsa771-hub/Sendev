// Template library (admin panel → Templates): submit to Meta on every WhatsApp account the app sends from,
// keep each account's review status, and give merchants only the approved ones.
import db from "../../db.server";
import { decrypt } from "../core/crypto.server";
import { GRAPH_VERSION, getConnection, type Connection } from "./config.server";
import { clearApprovedCache, createTemplate, deleteTemplate, listTemplates, submitMissingTemplates } from "./metaTemplates";
import { usableIn, type TemplateVar } from "./library";

/** Every WhatsApp Business Account the app sends from: the shared number (.env) and stores' own numbers. */
export async function accounts(): Promise<Connection[]> {
  const out = new Map<string, Connection>();
  const { WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN } = process.env;
  if (WHATSAPP_BUSINESS_ACCOUNT_ID && WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_ACCESS_TOKEN) {
    out.set(WHATSAPP_BUSINESS_ACCOUNT_ID, { wabaId: WHATSAPP_BUSINESS_ACCOUNT_ID, phoneNumberId: WHATSAPP_PHONE_NUMBER_ID, accessToken: WHATSAPP_ACCESS_TOKEN });
  }
  for (const r of await db.wabaConnection.findMany()) {
    if (!out.has(r.wabaId)) out.set(r.wabaId, { wabaId: r.wabaId, phoneNumberId: r.phoneNumberId, accessToken: decrypt(r.accessToken) });
  }
  return [...out.values()];
}

const creds = (c: Connection) => ({ ...c, version: GRAPH_VERSION });
const cleanReason = (r?: string | null) => (r && r !== "NONE" ? r : null);

type Row = Awaited<ReturnType<typeof db.libraryTemplate.findFirstOrThrow>>;

/** Sends one library template to one account and records the result. */
async function submitTo(t: Row, c: Connection) {
  let status = "PENDING";
  let reason: string | null = null;
  try {
    status = await createTemplate(creds(c), {
      name: t.name, category: t.category, language: t.language, body: t.body,
      example: JSON.parse(t.example) as string[], quickReplies: JSON.parse(t.buttons) as string[], footer: t.footer,
    });
  } catch (e) {
    const msg = (e as Error).message;
    // Already on this account (e.g. submitted before): read its real status on the next sync.
    if (/already exists|duplicate/i.test(msg)) status = "PENDING";
    else {
      status = "FAILED";
      reason = msg;
    }
  }
  await db.libraryTemplateStatus.upsert({
    where: { templateId_wabaId: { templateId: t.id, wabaId: c.wabaId } },
    create: { templateId: t.id, wabaId: c.wabaId, status, reason },
    update: { status, reason },
  });
  return { status, reason };
}

/** Submits a library template to every account. Returns how many accepted / failed. */
export async function submitLibraryTemplate(id: string) {
  const t = await db.libraryTemplate.findUniqueOrThrow({ where: { id } });
  const list = await accounts();
  if (!list.length) throw new Error("No WhatsApp account is connected (set the WhatsApp values in .env first).");
  const results = await Promise.all(list.map((c) => submitTo(t, c)));
  return { sent: results.filter((r) => r.status !== "FAILED").length, failed: results.filter((r) => r.status === "FAILED").map((r) => r.reason) };
}

/** Pulls every account's current review status from Meta (library and app templates). */
export async function syncLibraryStatuses() {
  const [list, templates] = await Promise.all([accounts(), db.libraryTemplate.findMany()]);
  for (const c of list) {
    const meta = await listTemplates(creds(c)).catch(() => null);
    if (!meta) continue;
    for (const t of templates) {
      const m = meta.find((x) => x.name === t.name && x.language === t.language);
      if (!m) continue;
      await db.libraryTemplateStatus.upsert({
        where: { templateId_wabaId: { templateId: t.id, wabaId: c.wabaId } },
        create: { templateId: t.id, wabaId: c.wabaId, status: m.status, reason: cleanReason(m.rejected_reason) },
        update: { status: m.status, reason: cleanReason(m.rejected_reason) },
      });
    }
    clearApprovedCache(c.wabaId);
  }
}

/** Meta webhook "message_template_status_update" for a library template. */
export async function onLibraryStatus(wabaId: string, name: string, language: string, status: string, reason?: string | null) {
  const t = await db.libraryTemplate.findUnique({ where: { name_language: { name, language } } });
  if (!t) return;
  await db.libraryTemplateStatus.upsert({
    where: { templateId_wabaId: { templateId: t.id, wabaId } },
    create: { templateId: t.id, wabaId, status, reason: cleanReason(reason) },
    update: { status, reason: cleanReason(reason) },
  });
}

/** Removes a template from every account and from the library. */
export async function deleteLibraryTemplate(id: string) {
  const t = await db.libraryTemplate.findUniqueOrThrow({ where: { id } });
  // Only delete on Meta if no other language of the same name is still in the library.
  const sameName = await db.libraryTemplate.count({ where: { name: t.name, NOT: { id } } });
  if (!sameName) await Promise.all((await accounts()).map((c) => deleteTemplate(creds(c), t.name).catch(() => null)));
  await db.libraryTemplate.delete({ where: { id } });
}

/** A newly connected account (a store's own number) gets the app's templates and the whole library. */
export async function setUpAccount(c: Connection) {
  await submitMissingTemplates(creds(c)).catch((e) => console.error("[templates] app templates", e));
  const missing = await db.libraryTemplate.findMany({ where: { statuses: { none: { wabaId: c.wabaId } } } });
  for (const t of missing) await submitTo(t, c);
}

export type MerchantTemplate = { id: string; name: string; title: string; category: string; language: string; body: string; buttons: string[]; footer: string | null; vars: TemplateVar[] };

/** The approved, visible library templates on the account this shop sends from. */
export async function approvedTemplates(shop: string, use: "campaign" | "automation"): Promise<MerchantTemplate[]> {
  const conn = await getConnection(shop);
  if (!conn) return [];
  const rows = await db.libraryTemplate.findMany({
    where: { active: true, statuses: { some: { wabaId: conn.wabaId, status: "APPROVED" } } },
    orderBy: { title: "asc" },
  });
  return rows
    .map((t) => ({ id: t.id, name: t.name, title: t.title, category: t.category, language: t.language, body: t.body, buttons: JSON.parse(t.buttons) as string[], footer: t.footer, vars: JSON.parse(t.vars) as TemplateVar[] }))
    .filter((t) => usableIn(t.vars, use));
}

/** One approved template for a shop (re-checked at send time). */
export async function approvedTemplate(shop: string, id: string, use: "campaign" | "automation") {
  return (await approvedTemplates(shop, use)).find((t) => t.id === id) ?? null;
}

/** App (built-in) templates: Meta status per account, for the admin panel. */
export async function appTemplateStatus() {
  const list = await accounts();
  return Promise.all(list.map(async (c) => ({ wabaId: c.wabaId, meta: await listTemplates(creds(c)).catch(() => null) })));
}

/** Submits any missing app templates on every account. */
export async function submitAppTemplates() {
  const out: string[] = [];
  for (const c of await accounts()) {
    const lines = await submitMissingTemplates(creds(c)).catch((e) => [`${c.wabaId}: ${(e as Error).message}`]);
    out.push(...lines.filter((l) => !/already on Meta/.test(l)).map((l) => `${c.wabaId} · ${l}`));
    clearApprovedCache(c.wabaId);
  }
  return out;
}
