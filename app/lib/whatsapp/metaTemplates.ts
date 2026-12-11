// Template management on Meta (no DB imports, so the CLI script can use it too).
import { TEMPLATES } from "./templates.ts";
import { OTP_TTL_MINUTES } from "../core/logic.ts";

export type MetaTemplate = {
  name: string;
  status: string; // APPROVED | PENDING | REJECTED | PAUSED | DISABLED
  category: string;
  language: string;
  rejected_reason?: string;
  components?: { type: string; format?: string; text?: string; buttons?: { type?: string; text: string; url?: string }[] }[];
};

type Creds = { wabaId: string; accessToken: string; version: string };
const url = (c: Creds) => `https://graph.facebook.com/${c.version}/${c.wabaId}/message_templates`;
const auth = (c: Creds) => ({ Authorization: `Bearer ${c.accessToken}`, "Content-Type": "application/json" });

const approvedCache = new Map<string, { at: number; names: Set<string> }>();

const listCache = new Map<string, { at: number; list: MetaTemplate[] }>();

/** Forget the cached template lists (after Meta reports a status change). */
export const clearApprovedCache = (wabaId?: string) => {
  if (wabaId) {
    approvedCache.delete(wabaId);
    listCache.delete(wabaId);
  } else {
    approvedCache.clear();
    listCache.clear();
  }
};

/** The account's templates, cached for a minute (pages that refresh themselves use this). */
export async function listTemplatesCached(c: Creds): Promise<MetaTemplate[]> {
  const hit = listCache.get(c.wabaId);
  if (hit && Date.now() - hit.at < 60_000) return hit.list;
  const list = await listTemplates(c);
  listCache.set(c.wabaId, { at: Date.now(), list });
  return list;
}

/** Approved template names on this WhatsApp account, cached for 10 minutes. */
export async function approvedTemplateNames(c: Creds) {
  const hit = approvedCache.get(c.wabaId);
  if (hit && Date.now() - hit.at < 600_000) return hit.names;
  const names = new Set((await listTemplates(c)).filter((t) => t.status === "APPROVED").map((t) => t.name));
  approvedCache.set(c.wabaId, { at: Date.now(), names });
  return names;
}

export async function listTemplates(c: Creds): Promise<MetaTemplate[]> {
  const res = await fetch(`${url(c)}?fields=name,status,category,language,rejected_reason,components&limit=200`, {
    headers: auth(c),
  });
  const json = (await res.json()) as { data?: MetaTemplate[]; error?: { message: string } };
  if (!res.ok) throw new Error(json.error?.message || `HTTP ${res.status}`);
  return json.data ?? [];
}

export type NewTemplate = { name: string; category: string; language: string; body: string; example: string[]; quickReplies?: string[]; footer?: string | null };

/** Creates one template on Meta. Returns Meta's status (PENDING/APPROVED/REJECTED) or throws with Meta's reason. */
export async function createTemplate(c: Creds, t: NewTemplate): Promise<string> {
  const components: object[] =
    t.category === "AUTHENTICATION"
      ? [
          { type: "BODY", add_security_recommendation: true },
          { type: "FOOTER", code_expiration_minutes: OTP_TTL_MINUTES },
          { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: "Copy code" }] },
        ]
      : [{ type: "BODY", text: t.body, ...(t.example.length ? { example: { body_text: [t.example] } } : {}) }];
  if (t.footer?.trim()) components.push({ type: "FOOTER", text: t.footer.trim() });
  if (t.quickReplies?.length) {
    components.push({ type: "BUTTONS", buttons: t.quickReplies.map((text) => ({ type: "QUICK_REPLY", text })) });
  }
  const res = await fetch(url(c), {
    method: "POST",
    headers: auth(c),
    body: JSON.stringify({ name: t.name, category: t.category, language: t.language, components }),
  });
  const json = (await res.json()) as { status?: string; error?: { message?: string; error_user_msg?: string } };
  if (!res.ok) throw new Error(json.error?.error_user_msg || json.error?.message || `HTTP ${res.status}`);
  return json.status ?? "PENDING";
}

/** Deletes a template (all its languages) from a WhatsApp account. */
export async function deleteTemplate(c: Creds, name: string) {
  const res = await fetch(`${url(c)}?name=${encodeURIComponent(name)}`, { method: "DELETE", headers: auth(c) });
  const json = (await res.json()) as { success?: boolean; error?: { message?: string; error_user_msg?: string } };
  if (!res.ok && !/not found|does not exist/i.test(json.error?.message ?? "")) throw new Error(json.error?.error_user_msg || json.error?.message || `HTTP ${res.status}`);
  approvedCache.delete(c.wabaId);
}

/** Submits every built-in app template that Meta doesn't have yet. Returns one line per template. */
export async function submitMissingTemplates(c: Creds): Promise<string[]> {
  const existing = new Set((await listTemplates(c)).map((t) => `${t.name}|${t.language}`));
  const out: string[] = [];
  for (const t of Object.values(TEMPLATES)) {
    if (existing.has(`${t.name}|${t.language}`)) {
      out.push(`${t.name}: already on Meta`);
      continue;
    }
    try {
      const status = await createTemplate(c, { ...t, quickReplies: "quickReplies" in t ? t.quickReplies : [] });
      out.push(`${t.name}: submitted (${status})`);
    } catch (e) {
      out.push(`${t.name}: ${(e as Error).message}`);
    }
  }
  return out;
}
