// Account-level WhatsApp problems (Meta billing, restricted account, number not registered, revoked token…).
// One such error means every message from that number will fail, so instead of failing them one by one:
// sending from the number is held for a while, the merchant sees a banner and Ops sees an alert.
// The alert clears by itself as soon as Meta reports a delivered or read message from that number again.
import db from "../../db.server";
import { logJob } from "../core/platform.server";

/** Meta error codes that concern the whole WhatsApp account or number, not one message. */
export const ACCOUNT_ERRORS: Record<number, string> = {
  131042: "Meta can't charge the WhatsApp account: add or fix the payment method in Meta Business Settings.",
  131031: "Meta has restricted or locked the WhatsApp account.",
  368: "Meta has temporarily blocked the WhatsApp account for a policy issue.",
  133010: "The phone number isn't registered on the WhatsApp Cloud API.",
  131045: "The phone number's registration is invalid; it needs to be registered again.",
  190: "The WhatsApp access token has expired or was revoked.",
  10: "The WhatsApp access token doesn't have permission to send from this number.",
};

/** How long sending is held after an account-level error before the queue tries again. */
export const HOLD_MS = 30 * 60_000;

export type AccountIssue = { code: number; message: string; meta: string; since: string; last: string };

const key = (phoneNumberId: string) => `wa_account_issue:${phoneNumberId}`;

export const isAccountError = (code: number | null | undefined) => code !== null && code !== undefined && code in ACCOUNT_ERRORS;

/** Records an account-level error for a number (keeps the first time it happened). */
export async function recordAccountIssue(phoneNumberId: string, code: number, metaMessage: string) {
  const now = new Date().toISOString();
  const prev = await accountIssue(phoneNumberId);
  const issue: AccountIssue = { code, message: ACCOUNT_ERRORS[code] ?? metaMessage, meta: metaMessage.slice(0, 300), since: prev?.since ?? now, last: now };
  await db.platformConfig.upsert({ where: { key: key(phoneNumberId) }, create: { key: key(phoneNumberId), value: JSON.stringify(issue) }, update: { value: JSON.stringify(issue) } });
  if (!prev) await logJob("whatsapp_account", false, `${phoneNumberId}: ${code} ${metaMessage}`);
}

export async function accountIssue(phoneNumberId: string): Promise<AccountIssue | null> {
  const row = await db.platformConfig.findUnique({ where: { key: key(phoneNumberId) } });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as AccountIssue;
  } catch {
    return null;
  }
}

/** Every number with an open issue, for the Ops console. */
export async function allAccountIssues() {
  const rows = await db.platformConfig.findMany({ where: { key: { startsWith: "wa_account_issue:" } } });
  return rows.flatMap((r) => {
    try {
      return [{ phoneNumberId: r.key.slice("wa_account_issue:".length), ...(JSON.parse(r.value) as AccountIssue) }];
    } catch {
      return [];
    }
  });
}

/** Meta delivered a message again: the account works, so the issue is over. */
export async function clearAccountIssue(phoneNumberId: string) {
  const { count } = await db.platformConfig.deleteMany({ where: { key: key(phoneNumberId) } });
  if (count) await logJob("whatsapp_account", true, `${phoneNumberId}: sending works again`);
}

/** When sending from this number may be tried again, or null if it isn't on hold. */
export function holdUntil(issue: AccountIssue | null): Date | null {
  if (!issue) return null;
  const until = new Date(new Date(issue.last).getTime() + HOLD_MS);
  return until.getTime() > Date.now() ? until : null;
}
