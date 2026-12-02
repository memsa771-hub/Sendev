// AES-256-GCM for secrets stored in the database (WhatsApp tokens, merchants' AI keys).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

try {
  process.loadEnvFile(".env");
} catch {
  /* real environment variables are used instead */
}

const key = () => {
  const k = process.env.APP_ENCRYPTION_KEY;
  if (!k) throw new Error("APP_ENCRYPTION_KEY is not set");
  return createHash("sha256").update(k).digest();
};

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `enc:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

/** Plain values saved before encryption was added are returned unchanged. */
export function decrypt(value: string) {
  if (!value.startsWith("enc:")) return value;
  const [, iv, tag, data] = value.split(":");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}
