import db from "../../db.server";

export function getSettings(shop: string) {
  return db.shopSettings.upsert({ where: { shop }, update: {}, create: { shop } });
}

/** The only way settings change: saves the values and records old and new in one transaction. */
export async function updateSettings(
  shop: string,
  data: Record<string, string | number | boolean | Date | null>,
  actor: { type: "merchant" | "admin"; id?: string | null } = { type: "merchant" },
) {
  const old = (await getSettings(shop)) as unknown as Record<string, unknown>;
  const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));
  const changes = Object.keys(data).filter((k) => text(old[k]) !== text(data[k]) && k !== "setupDone");
  await db.$transaction([
    db.shopSettings.update({ where: { shop }, data }),
    ...changes.map((key) =>
      db.settingsAudit.create({
        data: { shop, actorType: actor.type, actor: actor.id ?? null, key, oldValue: text(old[key]), newValue: text(data[key]) },
      }),
    ),
  ]);
}

export type Settings = Awaited<ReturnType<typeof getSettings>>;
