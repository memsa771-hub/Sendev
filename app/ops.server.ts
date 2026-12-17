// Ops console auth: completely separate from Shopify merchant login.
// Two passwords in .env give two roles; optional IP allowlist; every change goes to AuditLog.
import { createCookieSessionStorage, redirect } from "react-router";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { checkTotp } from "./lib/core/totp";
import db from "./db.server";
import "./lib/whatsapp/config.server"; // loads .env

export type OpsRole = "full" | "readonly" | "billing";

// The cookie signing secret. In production it must be set explicitly: a guessable or shared secret would
// let anyone forge a "full" ops session. Without it, the console stays closed (see opsConfigured).
const SESSION_SECRET = process.env.OPS_SESSION_SECRET || (process.env.NODE_ENV === "production" ? null : "dev-only-secret");

const storage = createCookieSessionStorage({
  cookie: {
    name: "__ops",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/", // client-side navigation requests /ops.data, which a path of /ops would not cover
    maxAge: 8 * 3600,
    secrets: [SESSION_SECRET ?? randomBytes(32).toString("hex")],
  },
});

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * The caller's IP. Each proxy appends to X-Forwarded-For, so the entries a client can't fake are the last
 * ones. OPS_TRUSTED_PROXIES (default 1) = how many proxies of our own sit in front of the app; we take the
 * address the outermost of them saw. The leftmost entry is whatever the client sent and is never trusted.
 */
export function clientIp(request: Request) {
  const hops = Math.max(1, Number(process.env.OPS_TRUSTED_PROXIES) || 1);
  const chain = (request.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (chain.length) return chain[Math.max(0, chain.length - hops)];
  return (request.headers.get("x-real-ip") ?? "").trim();
}

/** Changes when a named account's password or authenticator is reset, which ends its open sessions. */
const credentialStamp = (a: { passwordHash: string; totpSecret: string | null }) =>
  createHash("sha256").update(`${a.passwordHash}|${a.totpSecret ?? ""}`).digest("hex").slice(0, 16);

const splitList = (v: string | null | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** Addresses allowed to use the console: OPS_IP_ALLOWLIST in .env plus the list saved on the Admins page. Empty = allow all. */
export async function ipAllowlist() {
  const saved = (await db.platformConfig.findUnique({ where: { key: "ops_ip_allowlist" } }))?.value;
  return [...new Set([...splitList(process.env.OPS_IP_ALLOWLIST), ...splitList(saved)])];
}

export async function ipAllowed(request: Request) {
  const list = await ipAllowlist();
  return !list.length || list.includes(clientIp(request));
}

export function opsConfigured() {
  return Boolean(process.env.OPS_PASSWORD) && Boolean(SESSION_SECRET);
}

// ---- Named accounts: password hash and authenticator-app code ----

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  return same(scryptSync(password, salt, 64).toString("hex"), hash);
}

export async function login(request: Request, name: string, password: string, code = "") {
  if (!SESSION_SECRET) return { error: "The ops console is not configured (OPS_SESSION_SECRET is missing)." };
  if (!(await ipAllowed(request))) return { error: "Sign-in is not allowed from this network." };
  // 10 failed attempts from one network in 15 minutes locks sign-in there for a while, and 50 from
  // anywhere locks it for everyone (so rotating addresses doesn't help a password guesser).
  const ip = clientIp(request) || "unknown";
  const since = new Date(Date.now() - 15 * 60_000);
  const [recentFails, allFails] = await Promise.all([
    db.auditLog.count({ where: { action: "login_failed", detail: ip, createdAt: { gte: since } } }),
    db.auditLog.count({ where: { action: "login_failed", createdAt: { gte: since } } }),
  ]);
  if (recentFails >= 10 || allFails >= 50) return { error: "Too many failed attempts. Try again in 15 minutes." };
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
    session.set("stamp", credentialStamp(account));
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
  // Shared-password sign-ins are marked as such: the typed name is not verified, so the audit log must say so.
  const actor = `shared:${name.trim().slice(0, 50)}`;
  const session = await storage.getSession(request.headers.get("Cookie"));
  session.set("actor", actor);
  session.set("role", role);
  // A named account signed in here before: its id would otherwise decide this session's role.
  session.unset("adminId");
  session.unset("stamp");
  await audit(actor, "login", null, `${role} from ${clientIp(request) || "unknown IP"}`);
  return { headers: { "Set-Cookie": await storage.commitSession(session) }, role };
}

export async function logout(request: Request) {
  const session = await storage.getSession(request.headers.get("Cookie"));
  return redirect("/ops/login", { headers: { "Set-Cookie": await storage.destroySession(session) } });
}

/**
 * Use in every ops loader/action. `write` = the action changes something (blocked for read-only).
 * `billingPage` = the Billing board, the only page billing-only staff can open (and change).
 */
export async function requireOps(request: Request, write = false, billingPage = false) {
  if (!(await ipAllowed(request))) throw new Response("Forbidden", { status: 403 });
  const session = await storage.getSession(request.headers.get("Cookie"));
  const actor = session.get("actor") as string | undefined;
  let role = session.get("role") as OpsRole | undefined;
  if (!actor || !role || !SESSION_SECRET) throw redirect("/ops/login");
  // Named accounts: revoked, password/authenticator reset → signed out; role changes apply immediately.
  const adminId = session.get("adminId") as string | undefined;
  if (adminId) {
    const account = await db.adminUser.findUnique({ where: { id: adminId } });
    if (!account || account.status !== "active" || session.get("stamp") !== credentialStamp(account)) throw redirect("/ops/login");
    role = account.role as OpsRole;
  }
  if (role === "billing" && !billingPage) throw new Response("Billing access only", { status: 403 });
  if (write && role !== "full" && !(billingPage && role === "billing")) throw new Response("Read-only access", { status: 403 });
  return { actor, role, adminId: adminId ?? null };
}

export function audit(actor: string, action: string, shop: string | null, detail?: string | null) {
  return db.auditLog.create({ data: { actor, action, shop, detail: detail ?? null } });
}

/** Audit log filters from the URL (?who, ?action, ?shop, ?from, ?to), shared by the page and its CSV download. */
export function auditWhere(p: URLSearchParams) {
  const who = (p.get("who") ?? "").trim();
  const action = p.get("action") ?? "";
  const shop = (p.get("shop") ?? "").trim();
  const from = p.get("from") ?? "";
  const to = p.get("to") ?? "";
  return {
    ...(who ? { actor: { contains: who, mode: "insensitive" as const } } : {}),
    ...(action ? { action } : {}),
    ...(shop ? { shop: { contains: shop, mode: "insensitive" as const } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: new Date(`${from}T00:00:00`) } : {}), ...(to ? { lte: new Date(`${to}T23:59:59.999`) } : {}) } } : {}),
  };
}
