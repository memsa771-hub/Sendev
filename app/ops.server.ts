// Ops console auth: completely separate from Shopify merchant login.
// Two passwords in .env give two roles; optional IP allowlist; every change goes to AuditLog.
import { createCookieSessionStorage, redirect } from "react-router";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { checkTotp } from "./whatsapp/totp";
import db from "./db.server";
import "./whatsapp/config.server"; // loads .env

export type OpsRole = "full" | "readonly" | "billing";

const storage = createCookieSessionStorage({
  cookie: {
    name: "__ops",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/", // client-side navigation requests /ops.data, which a path of /ops would not cover
    maxAge: 8 * 3600,
    secrets: [process.env.OPS_SESSION_SECRET || process.env.SHOPIFY_API_SECRET || "dev-only-secret"],
  },
});

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function clientIp(request: Request) {
  return (request.headers.get("x-forwarded-for")?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "").trim();
}

/** OPS_IP_ALLOWLIST="1.2.3.4,5.6.7.8" (empty = allow all). */
export function ipAllowed(request: Request) {
  const list = (process.env.OPS_IP_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return !list.length || list.includes(clientIp(request));
}

export function opsConfigured() {
  return Boolean(process.env.OPS_PASSWORD);
}

// ---- Named accounts: password hash and authenticator-app code ----

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  return same(scryptSync(password, salt, 64).toString("hex"), hash);
}

export async function login(request: Request, name: string, password: string, code = "") {
  if (!ipAllowed(request)) return { error: "Sign-in is not allowed from this network." };
  // 10 failed attempts from one network in 15 minutes locks sign-in there for a while.
  const ip = clientIp(request) || "unknown";
  const recentFails = await db.auditLog.count({ where: { action: "login_failed", detail: ip, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } } });
  if (recentFails >= 10) return { error: "Too many failed attempts. Try again in 15 minutes." };
  const account = await db.adminUser.findUnique({ where: { email: name.trim().toLowerCase() } });
  if (account) {
    if (account.status !== "active" || !checkPassword(password, account.passwordHash) || !checkTotp(account.totpSecret, code.trim())) {
      await audit(account.email, "login_failed", null, ip);
      return { error: "Wrong email, password or code." };
    }
    const session = await storage.getSession(request.headers.get("Cookie"));
    session.set("actor", account.email);
    session.set("role", account.role);
    session.set("adminId", account.id);
    await audit(account.email, "login", null, `${account.role} from ${clientIp(request) || "unknown IP"}`);
    return { headers: { "Set-Cookie": await storage.commitSession(session) }, role: account.role as OpsRole };
  }
  let role: OpsRole | null = null;
  if (process.env.OPS_PASSWORD && same(password, process.env.OPS_PASSWORD)) role = "full";
  else if (process.env.OPS_READONLY_PASSWORD && same(password, process.env.OPS_READONLY_PASSWORD)) role = "readonly";
  if (!role || !name.trim()) {
    await audit(name.trim() || "unknown", "login_failed", null, ip);
    return { error: "Wrong name or password." };
  }
  const session = await storage.getSession(request.headers.get("Cookie"));
  session.set("actor", name.trim().slice(0, 60));
  session.set("role", role);
  await audit(name.trim(), "login", null, `${role} from ${clientIp(request) || "unknown IP"}`);
  return { headers: { "Set-Cookie": await storage.commitSession(session) }, role };
}

export async function logout(request: Request) {
  const session = await storage.getSession(request.headers.get("Cookie"));
  return redirect("/ops/login", { headers: { "Set-Cookie": await storage.destroySession(session) } });
}

/** Use in every ops loader/action. `write` = the action changes something (blocked for read-only). */
export async function requireOps(request: Request, write = false, billingPage = false) {
  if (!ipAllowed(request)) throw new Response("Forbidden", { status: 403 });
  const session = await storage.getSession(request.headers.get("Cookie"));
  const actor = session.get("actor") as string | undefined;
  const role = session.get("role") as OpsRole | undefined;
  if (!actor || !role) throw redirect("/ops/login");
  // A revoked account loses access on its next request.
  const adminId = session.get("adminId") as string | undefined;
  if (adminId && (await db.adminUser.findUnique({ where: { id: adminId } }))?.status !== "active") throw redirect("/ops/login");
  if (role === "billing" && !billingPage) throw new Response("Billing access only", { status: 403 });
  if (write && role !== "full") throw new Response("Read-only access", { status: 403 });
  return { actor, role };
}

export function audit(actor: string, action: string, shop: string | null, detail?: string | null) {
  return db.auditLog.create({ data: { actor, action, shop, detail: detail ?? null } });
}
