import db from "../../db.server";
import { decrypt } from "../core/crypto.server";

// Load .env into process.env (existing variables are not overwritten).
try {
  process.loadEnvFile(".env");
} catch {
  /* no .env file: rely on real environment variables */
}

export const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v23.0";
export const META_APP_SECRET = process.env.META_APP_SECRET || "";
export const WEBHOOK_VERIFY_TOKEN = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "";

export type Connection = { wabaId: string; phoneNumberId: string; accessToken: string };

/** The shop's own WhatsApp number (Embedded Signup), else the .env test number. */
export async function getConnection(shop: string): Promise<Connection | null> {
  const row = await db.wabaConnection.findUnique({ where: { shop } });
  if (row) return { ...row, accessToken: decrypt(row.accessToken) };
  const { WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN } = process.env;
  if (WHATSAPP_BUSINESS_ACCOUNT_ID && WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_ACCESS_TOKEN) {
    // The store can disconnect the app's shared number (Settings → WhatsApp → Disconnect).
    const s = await db.shopSettings.findUnique({ where: { shop }, select: { sharedOff: true } });
    if (s?.sharedOff) return null;
    return {
      wabaId: WHATSAPP_BUSINESS_ACCOUNT_ID,
      phoneNumberId: WHATSAPP_PHONE_NUMBER_ID,
      accessToken: WHATSAPP_ACCESS_TOKEN,
    };
  }
  return null;
}
