// Which Meta template to send, and merchant edits/translations of the app's templates.
// Every edit is submitted as a new Meta template (key_v2, key_v3, ...); the previous
// approved version keeps sending until Meta approves the new one.
import db from "../db.server";
import { GRAPH_VERSION, getConnection, type Connection } from "./config.server";
import { createTemplate, listTemplates } from "./metaTemplates";
import { getSettings } from "./settings.server";
import { TEMPLATES, flagTemplateRisk, validateTemplateEdit, versionName, type TemplateKey } from "./templates";

/** The approved template to send for this shop: its language first, then English, then the built-in. */
export async function resolveTemplate(shop: string, key: TemplateKey, locale?: string | null): Promise<{ name: string; language: string }> {
  const { language, messageStyle } = await getSettings(shop);
  // Message style picks the wording variant for confirmation and COD messages.
  if ((key === "order_confirmation" || key === "cod_order_verification") && messageStyle !== "friendly") {
    key = `${key}_${messageStyle}` as TemplateKey;
  }
  const t = TEMPLATES[key];
  const conn = await getConnection(shop);
  if (!conn) return { name: t.name, language: t.language };
  // The customer's own language first, then the store's, then English.
  for (const lang of [...new Set([locale, language, "en"].filter(Boolean) as string[])]) {
    const v = await db.templateVersion.findFirst({
      where: { wabaId: conn.wabaId, key, language: lang, status: "APPROVED" },
      orderBy: { version: "desc" },
    });
    if (v) return { name: v.name, language: v.language };
    if (lang === t.language) return { name: t.name, language: t.language };
  }
  return { name: t.name, language: t.language };
}

/** Pulls current statuses from Meta into our version rows. Returns Meta's list for the page. */
export async function syncTemplateStatuses(conn: Connection) {
  const meta = await listTemplates({ ...conn, version: GRAPH_VERSION });
  const rows = await db.templateVersion.findMany({ where: { wabaId: conn.wabaId } });
  for (const r of rows) {
    const m = meta.find((x) => x.name === r.name && x.language === r.language);
    if (m && (m.status !== r.status || (m.rejected_reason ?? null) !== r.reason)) {
      await db.templateVersion.update({
        where: { id: r.id },
        data: { status: m.status, reason: m.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : null },
      });
    }
  }
  return meta;
}

/** Meta webhook "message_template_status_update". */
export async function onTemplateStatus(name: string, language: string, status: string, reason?: string | null) {
  await db.templateVersion.updateMany({
    where: { name, language },
    data: { status, reason: reason && reason !== "NONE" ? reason : null },
  });
}

export async function submitTemplateEdit(shop: string, key: TemplateKey, language: string, body: string, buttons: string[]) {
  const t = TEMPLATES[key];
  const errors = validateTemplateEdit({ body: t.body, quickReplies: "quickReplies" in t ? t.quickReplies : [] }, body, buttons);
  if (errors.length) return { ok: false as const, errors };
  const conn = await getConnection(shop);
  if (!conn) return { ok: false as const, errors: ["Connect WhatsApp first."] };

  const last = await db.templateVersion.findFirst({ where: { wabaId: conn.wabaId, key, language }, orderBy: { version: "desc" } });
  // English v1 is the built-in template already on Meta, so English edits start at v2.
  const version = (last?.version ?? (language === t.language ? 1 : 0)) + 1;
  const name = versionName(key, version);
  let status = "PENDING";
  let reason: string | null = null;
  const risky = flagTemplateRisk(body);
  if (risky) {
    await db.templateVersion.create({
      data: { wabaId: conn.wabaId, shop, key, language, version, name, body: body.trim(), buttons: JSON.stringify(buttons), status: "FLAGGED", reason: `Waiting for internal review: contains "${risky}"` },
    });
    return { ok: true as const, name, status: "FLAGGED" };
  }
  try {
    status = await createTemplate({ ...conn, version: GRAPH_VERSION }, {
      name, category: t.category, language, body: body.trim(), example: t.example, quickReplies: buttons,
    });
  } catch (e) {
    status = "FAILED";
    reason = (e as Error).message;
  }
  await db.templateVersion.create({
    data: { wabaId: conn.wabaId, shop, key, language, version, name, body: body.trim(), buttons: JSON.stringify(buttons), status, reason },
  });
  return status === "FAILED" ? { ok: false as const, errors: [`Meta: ${reason}`] } : { ok: true as const, name, status };
}

/** Ops decision on a flagged template. Approving sends it to Meta. */
export async function reviewTemplate(id: string, approve: boolean, reason: string) {
  const v = await db.templateVersion.findFirstOrThrow({ where: { id, status: "FLAGGED" } });
  if (!approve) {
    await db.templateVersion.update({ where: { id }, data: { status: "REJECTED", reason: `Internal review: ${reason || "not approved"}` } });
    return;
  }
  const conn = v.shop ? await getConnection(v.shop) : null;
  if (!conn) throw new Error("WhatsApp is not connected for this shop");
  const t = TEMPLATES[v.key as TemplateKey];
  const status = await createTemplate({ ...conn, version: GRAPH_VERSION }, {
    name: v.name, category: t.category, language: v.language, body: v.body, example: t.example, quickReplies: JSON.parse(v.buttons) as string[],
  });
  await db.templateVersion.update({ where: { id }, data: { status, reason: null } });
}
