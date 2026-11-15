import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { randomBytes } from "node:crypto";
import db from "../db.server";
import { audit, hashPassword, requireOps } from "../ops.server";
import { newTotpSecret } from "../whatsapp/totp";
import { Badge, PageHead } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const users = await db.adminUser.findMany({ orderBy: { createdAt: "desc" }, select: { id: true, email: true, name: true, role: true, status: true } });
  return { role, users };
};

type Result = { error?: string; created?: { email: string; password: string; secret: string } };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { actor } = await requireOps(request, true);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "revoke" || intent === "restore") {
    const u = await db.adminUser.update({ where: { id: String(form.get("id")) }, data: { status: intent === "revoke" ? "revoked" : "active" } });
    await audit(actor, `admin_${intent}`, null, u.email);
    return {};
  }
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim();
  const role = String(form.get("role"));
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !name || !["full", "readonly", "billing"].includes(role)) return { error: "Enter a name, a valid email and a role." };
  if (await db.adminUser.findUnique({ where: { email } })) return { error: "That email already has an account." };
  const password = randomBytes(12).toString("base64url");
  const secret = newTotpSecret();
  await db.adminUser.create({ data: { email, name, role, passwordHash: hashPassword(password), totpSecret: secret } });
  await audit(actor, "admin_invite", null, `${email} as ${role}`);
  return { created: { email, password, secret } };
};

export default function OpsUsers() {
  const { role, users } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = role !== "full";
  return (
    <>
      <PageHead title="Admin accounts" lede="Each person signs in with email, password and an authenticator-app code." />
      {f.data?.error && <div className="err">{f.data.error}</div>}
      {f.data?.created && (
        <div className="note" style={{ marginBottom: 16, display: "block" }}>
          <b>Share these privately. They are shown only once.</b>
          <div className="mono small">Email: {f.data.created.email}</div>
          <div className="mono small">Temporary password: {f.data.created.password}</div>
          <div className="mono small">Authenticator setup key: {f.data.created.secret}</div>
        </div>
      )}
      <div className="grid g2">
        <div className="card">
          <table className="tbl"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id}><td>{u.name}<div className="small faint">{u.email}</div></td><td>{u.role}</td>
                <td><Badge k={u.status === "active" ? "yes" : "no"} dot>{u.status}</Badge></td>
                <td className="r"><button className="btn sm ghost" disabled={ro} onClick={() => f.submit({ intent: u.status === "active" ? "revoke" : "restore", id: u.id }, { method: "post" })}>{u.status === "active" ? "Revoke" : "Restore"}</button></td></tr>
            ))}</tbody></table>
          {!users.length && <div className="empty">No named accounts yet.</div>}
        </div>
        <f.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <div className="t">Add an admin</div>
          <input type="hidden" name="intent" value="invite" />
          <input className="input" name="name" placeholder="Name" disabled={ro} aria-label="Name" />
          <input className="input" name="email" type="email" placeholder="Email" disabled={ro} aria-label="Email" />
          <select className="select" name="role" disabled={ro} aria-label="Role"><option value="readonly">Read-only</option><option value="full">Full control</option><option value="billing">Billing only</option></select>
          <button className="btn primary" disabled={ro}>Create account</button>
        </f.Form>
      </div>
    </>
  );
}
