// Platform-wide options managed from the Ops console, and job health records.
import db from "../../db.server";

export const CATALOG_DEFAULTS = { catalog_retries: [0, 1, 2, 3], catalog_wait: [2, 6, 24], catalog_cart_hours: [1, 24, 48], catalog_rule_hours: [0, 1, 24, 48, 72, 168] };
export type CatalogKey = keyof typeof CATALOG_DEFAULTS;

export async function getCatalog(key: CatalogKey): Promise<number[]> {
  const row = await db.platformConfig.findUnique({ where: { key } });
  if (!row) return CATALOG_DEFAULTS[key];
  try {
    return JSON.parse(row.value) as number[];
  } catch {
    return CATALOG_DEFAULTS[key];
  }
}

export async function getConfig(key: string, fallback: string) {
  return (await db.platformConfig.findUnique({ where: { key } }))?.value ?? fallback;
}

export function setConfig(key: string, value: string) {
  return db.platformConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export function logJob(job: string, ok: boolean, error?: string) {
  return db.jobLog.create({ data: { job, ok, error: error?.slice(0, 500) } }).catch(() => {});
}

const running = new Set<string>();

/** Runs a background job and records whether it worked. A job never overlaps with its own previous run. */
export function tracked(job: string, fn: () => Promise<unknown>) {
  if (running.has(job)) return Promise.resolve();
  running.add(job);
  return fn()
    .finally(() => running.delete(job))
    .then(() => logJob(job, true))
    .catch((e) => {
      console.error(`[job] ${job}`, e);
      return logJob(job, false, String((e as Error)?.message ?? e));
    });
}

/** Deletes old message content and job records, per the retention setting. */
export async function runRetention(now = new Date()) {
  // The privacy policy promises 90 days, so a longer setting never applies.
  const days = Math.min(90, Number(await getConfig("retention_days", "90")) || 90);
  const before = new Date(now.getTime() - days * 86_400_000);
  await db.message.updateMany({ where: { createdAt: { lt: before }, params: { not: "[]" } }, data: { params: "[]" } });
  await db.chatMessage.updateMany({ where: { createdAt: { lt: before }, text: { not: "[removed]" } }, data: { text: "[removed]" } });
  await db.jobLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
}
