// Minimal client for the WhatsApp Cloud API (Meta Graph API, REST).
import { GRAPH_VERSION, type Connection } from "./config.server";

export class WhatsAppError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
  ) {
    super(message);
  }
  /** 4xx errors (bad number, template not approved, ...) won't fix themselves on retry. */
  get retryable() {
    return this.status >= 500 || this.status === 429 || this.code === 130429 || this.code === 131056;
  }
}

type GraphResponse = {
  messages?: { id: string }[];
  error?: { message?: string; code?: number };
};

async function post(conn: Connection, path: string, body: unknown): Promise<GraphResponse> {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as GraphResponse;
  if (!res.ok) {
    throw new WhatsAppError(json?.error?.message || `HTTP ${res.status}`, res.status, json?.error?.code);
  }
  return json;
}

/** Sends a prepared message body; returns the WhatsApp message id (wamid). */
export async function sendMessage(conn: Connection, body: object): Promise<string> {
  const json = await post(conn, `${conn.phoneNumberId}/messages`, body);
  const id = json.messages?.[0]?.id;
  if (!id) throw new WhatsAppError("Meta returned no message id", 500);
  return id;
}

export type PhoneInfo = { display_phone_number?: string; verified_name?: string; quality_rating?: string; messaging_limit_tier?: string; status?: string; name_status?: string };

/** Number, business name and quality rating shown on Home / Connect. */
const phoneCache = new Map<string, { at: number; info: PhoneInfo }>();

/** After connecting, changing or removing a number. */
export const forgetPhoneInfo = (phoneNumberId: string) => phoneCache.delete(phoneNumberId);

/** The number's name, status and quality from Meta, cached for a minute. */
export async function getPhoneInfo(conn: Connection): Promise<PhoneInfo | null> {
  const hit = phoneCache.get(conn.phoneNumberId);
  if (hit && Date.now() - hit.at < 60_000) return hit.info;
  const info = await fetchPhoneInfo(conn);
  if (info) phoneCache.set(conn.phoneNumberId, { at: Date.now(), info });
  return info;
}

async function fetchPhoneInfo(conn: Connection): Promise<PhoneInfo | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${conn.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,status,name_status`,
      { headers: { Authorization: `Bearer ${conn.accessToken}` } },
    );
    return res.ok ? ((await res.json()) as PhoneInfo) : null;
  } catch {
    return null;
  }
}

/** Free-form text; only allowed inside the 24h window after the customer messaged us. */
export function sendText(conn: Connection, to: string, text: string) {
  return sendMessage(conn, { messaging_product: "whatsapp", to, type: "text", text: { body: text } });
}

/** Up to 3 reply buttons (title max 20 chars); only inside the 24h window. */
export function sendButtons(conn: Connection, to: string, text: string, buttons: { id: string; title: string }[]) {
  return sendMessage(conn, {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
    },
  });
}

/** Menu of up to 10 choices (title max 24 chars); also only inside the 24h window. */
export function sendList(conn: Connection, to: string, text: string, button: string, rows: { id: string; title: string }[]) {
  return sendMessage(conn, {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text },
      action: { button: button.slice(0, 20), sections: [{ title: "Options", rows: rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 24) })) }] },
    },
  });
}

