import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { randomBytes } from "node:crypto";
import db from "../db.server";
import { audit, checkPassword, clientIp, hashPassword, requireOps } from "../ops.server";
import { newTotpSecret } from "../lib/core/totp";
import { Badge, PageHead, When } from "../components/ui";

const ROLES = { full: "Full control", readonly: "Read-only", billing: "Billing only" } as const;
type Role = keyof typeof ROLES;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // Billing-only staff come here for one thing: changing their own password.
  const { role, adminId } = await requireOps(request, false, true);
  if (role === "billing") return { role, me: adminId, myIp: "", envAllowlist: [], allowlist: "", users: [] };
  const [users, saved] = await Promise.all([
    db.adminUser.findMany({ orderBy: { createdAt: "desc" }, select: { id: true, email: true, name: true, role: true, status: true, createdAt: true } }),
    db.platformConfig.findUnique({ where: { key: "ops_ip_allowlist" } }),
  ]);
  return {
    role,
    me: adminId,
    myIp: clientIp(request) || "unknown",
    envAllowlist: (process.env.OPS_IP_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    allowlist: saved?.value ?? "",
    users: users.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
  };
};

type Result = { ok?: boolean; message?: string; error?: string; created?: { email: string; password: string; secret: string; reset?: boolean } };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const form = await request.formData();
  const intent = String(form.get("intent"));

  // Any named account may change its own password, whatever its role.
  if (intent === "my_password") {
    const { actor, adminId } = await requireOps(request, false, true);
    if (!adminId) return { error: "Shared-password sign-ins have no account to change. Ask a full admin to create one for you." };
    const me = await db.adminUser.findUnique({ where: { id: adminId } });
    if (!me || !checkPassword(String(form.get("current") ?? ""), me.passwordHash)) return { error: "Your current password is wrong." };
    const next = String(form.get("next") ?? "");
    if (next.length < 12) return { error: "The new password needs at least 12 characters." };
    await db.adminUser.update({ where: { id: adminId }, data: { passwordHash: hashPassword(next) } });
    await audit(actor, "admin_password_change", null, me.email);
    return { ok: true, message: "Password changed." };
  }

  const { actor, adminId } = await requireOps(request, true);

  if (intent === "allowlist") {
    const list = String(form.get("allowlist") ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (list.some((ip) => !/^[0-9a-fA-F:.]+$/.test(ip))) return { error: "Enter IP addresses separated by commas." };
    // Never lock out the person saving it.
    const ip = clientIp(request);
    const env = (process.env.OPS_IP_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length && !list.includes(ip) && !env.includes(ip)) return { error: `Your own address (${ip || "unknown"}) must be on the list, or you would lock yourself out.` };
    await db.platformConfig.upsert({ where: { key: "ops_ip_allowlist" }, create: { key: "ops_ip_allowlist", value: list.join(", ") }, update: { value: list.join(", ") } });
    await audit(actor, "ip_allowlist", null, list.join(", ") || "cleared (all addresses allowed)");
    return { ok: true, message: list.length ? "Allowlist saved. Only these addresses can sign in." : "Allowlist cleared. Any address can sign in." };
  }

  if (intent === "invite") {
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const name = String(form.get("name") ?? "").trim().slice(0, 80);
    const role = String(form.get("role"));
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name || !(role in ROLES)) return { error: "Enter a name, a valid email and a role." };
    if (await db.adminUser.findUnique({ where: { email } })) return { error: "That email already has an account." };
    const password = randomBytes(12).toString("base64url");
    const secret = newTotpSecret();
    await db.adminUser.create({ data: { email, name, role, passwordHash: hashPassword(password), totpSecret: secret } });
    await audit(actor, "admin_invite", null, `${email} as ${role}`);
    return { created: { email, password, secret } };
  }

  const u = await db.adminUser.findUnique({ where: { id: String(form.get("id")) } });
  if (!u) return { error: "That account no longer exists." };
  if (u.id === adminId) return { error: "You can't change your own access. Ask another full admin." };

  if (intent === "role") {
    const role = String(form.get("role"));
    if (!(role in ROLES)) return { error: "Unknown role" };
    await db.adminUser.update({ where: { id: u.id }, data: { role } });
    await audit(actor, "admin_role", null, `${u.email}: ${u.role} → ${role}`);
    return { ok: true, message: `${u.name} is now ${ROLES[role as Role]}. It applies right away.` };
  }
  if (intent === "revoke" || intent === "restore") {
    await db.adminUser.update({ where: { id: u.id }, data: { status: intent === "revoke" ? "revoked" : "active" } });
    await audit(actor, `admin_${intent}`, null, u.email);
    return { ok: true, message: intent === "revoke" ? `${u.name} can no longer sign in.` : `${u.name} can sign in again.` };
  }
  if (intent === "reset") {
    const password = randomBytes(12).toString("base64url");
    const secret = newTotpSecret();
    await db.adminUser.update({ where: { id: u.id }, data: { passwordHash: hashPassword(password), totpSecret: secret } });
    await audit(actor, "admin_reset", null, u.email);
    return { created: { email: u.email, password, secret, reset: true } };
  }
  if (intent === "delete") {
    if (u.status !== "revoked") return { error: "Revoke the account first, then delete it." };
    await db.adminUser.delete({ where: { id: u.id } });
    await audit(actor, "admin_delete", null, u.email);
    return { ok: true, message: `${u.name}'s account was deleted. Their audit history stays.` };
  }
  return { error: "Unknown action" };
};

function UserRow({ u, ro, me }: { u: Awaited<ReturnType<typeof loader>>["users"][number]; ro: boolean; me: boolean }) {
  const f = useFetcher<typeof action>();
  const post = (data: Record<string, string>) => f.submit({ id: u.id, ...data }, { method: "post" });
  const off = ro || me || f.state !== "idle";
  return (
    <tr>
      <td>{u.name}{me && <span className="small faint"> (you)</span>}<div className="small faint">{u.email}</div>
        {f.data?.error && <div className="small" style={{ color: "var(--no)" }}>{f.data.error}</div>}
        {f.data?.message && <div className="small" style={{ color: "var(--yes)" }}>{f.data.message}</div>}
        {f.data?.created && (
          <div className="note" style={{ display: "block", marginTop: 6 }}>
            <b>New sign-in details. Share privately; shown once.</b>
            <div className="mono small">Temporary password: {f.data.created.password}</div>
            <div className="mono small">Authenticator setup key: {f.data.created.secret}</div>
          </div>
        )}
      </td>
      <td>
        <select className="select" value={u.role} disabled={off} aria-label={`Role for ${u.name}`} style={{ width: 140 }}
          onChange={(e) => post({ intent: "role", role: e.target.value })}>
          {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </td>
      <td><Badge k={u.status === "active" ? "yes" : "no"} dot>{u.status}</Badge></td>
      <td className="small faint"><When at={u.createdAt} date /></td>
      <td className="r">
        <div className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
          <button className="btn sm ghost" disabled={off} onClick={() => confirm(`Give ${u.name} a new password and authenticator key? Their current ones stop working.`) && post({ intent: "reset" })}>Reset sign-in</button>
          <button className="btn sm ghost" disabled={off} onClick={() => post({ intent: u.status === "active" ? "revoke" : "restore" })}>{u.status === "active" ? "Revoke" : "Restore"}</button>
          {u.status === "revoked" && (
            <button className="btn sm ghost" style={{ color: "var(--no)" }} disabled={off} onClick={() => confirm(`Delete ${u.name}'s account? This cannot be undone.`) && post({ intent: "delete" })}>Delete</button>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function OpsUsers() {
  const d = useLoaderData<typeof loader>();
  const invite = useFetcher<typeof action>();
  const pw = useFetcher<typeof action>();
  const ip = useFetcher<typeof action>();
  const ro = d.role !== "full";
  const Msg = ({ r }: { r?: Result }) => (r?.error ? <div className="err">{r.error}</div> : r?.message ? <div className="toast-ok">{r.message}</div> : null);
  const password = (
    <pw.Form method="post" className="card pad stack" style={{ gap: 10 }}>
      <div className="t">Change my password</div>
      <input type="hidden" name="intent" value="my_password" />
      <input className="input" name="current" type="password" placeholder="Current password" autoComplete="current-password" disabled={!d.me} aria-label="Current password" />
      <input className="input" name="next" type="password" placeholder="New password (12+ characters)" autoComplete="new-password" disabled={!d.me} aria-label="New password" />
      {!d.me && <div className="small faint">You signed in with a shared password, which is set in the server .env.</div>}
      <Msg r={pw.data} />
      <button className="btn" disabled={!d.me || pw.state !== "idle"}>Change password</button>
    </pw.Form>
  );
  if (d.role === "billing") return <><PageHead title="My password" lede="Changing it signs out your other sessions." /><div style={{ maxWidth: 460 }}>{password}</div></>;
  return (
    <>
      <PageHead title="Admin accounts" lede="Each person signs in with email, password and an authenticator-app code. Every change here is in the audit log." />
      {invite.data?.created && (
        <div className="note" style={{ marginBottom: 16, display: "block" }}>
          <b>Share these privately. They are shown only once.</b>
          <div className="mono small">Email: {invite.data.created.email}</div>
          <div className="mono small">Temporary password: {invite.data.created.password}</div>
          <div className="mono small">Authenticator setup key: {invite.data.created.secret}</div>
        </div>
      )}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Added</th><th /></tr></thead>
          <tbody>{d.users.map((u) => <UserRow key={u.id} u={u} ro={ro} me={u.id === d.me} />)}</tbody></table></div>
        {!d.users.length && <div className="empty">No named accounts yet. The shared passwords in .env still work; named accounts add 2FA and a name in the audit log.</div>}
      </div>
      <div className="grid g2">
        <invite.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <div className="t">Add an admin</div>
          <div className="small faint">Full control: everything, including the danger zone and admins. Read-only: sees every page, changes nothing. Billing only: the Billing page only.</div>
          <input type="hidden" name="intent" value="invite" />
          <input className="input" name="name" placeholder="Name" disabled={ro} aria-label="Name" />
          <input className="input" name="email" type="email" placeholder="Email" disabled={ro} aria-label="Email" />
          <select className="select" name="role" disabled={ro} aria-label="Role">{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <Msg r={invite.data?.created ? undefined : invite.data} />
          <button className="btn primary" disabled={ro || invite.state !== "idle"}>Create account</button>
        </invite.Form>
        <div className="stack">
          <ip.Form method="post" className="card pad stack" style={{ gap: 10 }}>
            <div className="t">Sign-in IP allowlist</div>
            <div className="small faint">Only these addresses can open the console. Leave empty to allow any address (password and 2FA still apply). Your address: <span className="mono">{d.myIp}</span>
              {d.envAllowlist.length > 0 && <> · Also allowed from the server config: <span className="mono">{d.envAllowlist.join(", ")}</span></>}</div>
            <input type="hidden" name="intent" value="allowlist" />
            <input className="input mono" name="allowlist" defaultValue={d.allowlist} placeholder="e.g. 203.0.113.10, 198.51.100.7" disabled={ro} aria-label="Allowed IP addresses" />
            <Msg r={ip.data} />
            <button className="btn" disabled={ro || ip.state !== "idle"}>Save allowlist</button>
          </ip.Form>
          {password}
        </div>
      </div>
    </>
  );
}
