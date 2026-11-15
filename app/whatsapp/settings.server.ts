import db from "../db.server";

export function getSettings(shop: string) {
  return db.shopSettings.upsert({ where: { shop }, update: {}, create: { shop } });
}

/** The only way settings change: saves the values and records old and new in one transaction. */
export async function updateSettings(
  shop: string,
  data: Record<string, string | number | boolean | null>,
  actor: { type: "merchant" | "admin"; id?: string | null } = { type: "merchant" },
) {
  const old = (await getSettings(shop)) as unknown as Record<string, unknown>;
  const changes = Object.keys(data).filter((k) => String(old[k] ?? "") !== String(data[k] ?? "") && k !== "setupDone");
  await db.$transaction([
    db.shopSettings.update({ where: { shop }, data }),
    ...changes.map((key) =>
      db.settingsAudit.create({
        data: { shop, actorType: actor.type, actor: actor.id ?? null, key, oldValue: String(old[key] ?? ""), newValue: String(data[key] ?? "") },
      }),
    ),
  ]);
}

export type Settings = Awaited<ReturnType<typeof getSettings>>;
