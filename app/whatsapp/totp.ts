// Authenticator-app codes (RFC 6238) for named Ops console accounts.
import { createHmac, randomBytes } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newTotpSecret() {
  return [...randomBytes(20)].map((b) => B32[b % 32]).join("");
}

export function totp(secret: string, step: number) {
  let bits = "";
  for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function checkTotp(secret: string, code: string, now = Date.now()) {
  const step = Math.floor(now / 30_000);
  return [-1, 0, 1].some((d) => totp(secret, step + d) === code);
}
