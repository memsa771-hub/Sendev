// One API key per shop. After a rotation the old key keeps working for 24 hours.
import { createHash, randomBytes } from "node:crypto";
import db from "../../db.server";
import { encrypt } from "./crypto.server";

const hash = (k: string) => createHash("sha256").update(k).digest("hex");

export async function rotateKey(shop: string) {
  const key = `mfs_${randomBytes(24).toString("base64url")}`;
  const secret = encrypt(randomBytes(32).toString("hex"));
  const old = await db.shopApiKey.findUnique({ where: { shop } });
  const data = {
    keyHash: hash(key),
    last4: key.slice(-4),
    signingSecret: secret,
    rotatedAt: new Date(),
    oldKeyHash: old?.keyHash ?? null,
    oldValidUntil: old ? new Date(Date.now() + 86_400_000) : null,
  };
  await db.shopApiKey.upsert({ where: { shop }, create: { shop, ...data }, update: data });
  return key;
}

export const revokeKey = (shop: string) => db.shopApiKey.deleteMany({ where: { shop } });

export async function shopForKey(key: string) {
  const h = hash(key);
  const row = await db.shopApiKey.findFirst({ where: { OR: [{ keyHash: h }, { oldKeyHash: h, oldValidUntil: { gt: new Date() } }] } });
  return row?.shop ?? null;
}
