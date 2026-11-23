import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { ipAllowed, login, opsConfigured } from "../ops.server";

export const loader = async ({ request }: LoaderFunctionArgs) => ({ configured: opsConfigured(), allowed: await ipAllowed(request) });

export const action = async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  const r = await login(request, String(form.get("name") ?? ""), String(form.get("password") ?? ""), String(form.get("code") ?? ""));
  if ("error" in r) return { error: r.error };
  return redirect(r.role === "billing" ? "/ops/billing" : "/ops", { headers: r.headers });
};

export default function OpsLogin() {
  const { configured, allowed } = useLoaderData<typeof loader>();
  const data = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  return (
    <div style={{ minHeight: "80vh", display: "grid", placeItems: "center" }}>
      <div style={{ width: "100%", maxWidth: 400 }}>
        <div className="row" style={{ justifyContent: "center", marginBottom: 18 }}>
          <div className="app-mark" style={{ width: 36, height: 36, borderRadius: 10 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>
          </div>
        </div>
        <div className="card" style={{ padding: 28 }}>
          <h1 className="h1" style={{ fontSize: 20, textAlign: "center" }}>Sign in to Sendev Ops</h1>
          <p className="small faint" style={{ textAlign: "center", margin: "6px 0 22px" }}>Internal team only. Merchants sign in through Shopify.</p>
          {!configured ? (
            <div className="note">Set OPS_PASSWORD in the server .env to turn on the console.</div>
          ) : !allowed ? (
            <div className="note">Sign-in isn&apos;t allowed from this network.</div>
          ) : (
            <Form method="post" className="stack" style={{ gap: 14 }}>
              <label className="field"><span className="label">Email or name</span>
                <input className="input" name="name" autoComplete="username" required /></label>
              <label className="field"><span className="label">Password</span>
                <input className="input" name="password" type="password" autoComplete="current-password" required /></label>
              <label className="field"><span className="label">Authenticator code <span className="faint">(only if you set one up)</span></span>
                <input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} /></label>
              {data?.error && <div className="err" role="alert">{data.error}</div>}
              <button className="btn primary" type="submit" disabled={busy} style={{ height: 38 }}>{busy ? "Signing in…" : "Sign in"}</button>
            </Form>
          )}
        </div>
        <p className="small faint" style={{ textAlign: "center", marginTop: 14 }}>Sessions end after 8 hours. Repeated failed attempts are blocked for 15 minutes.</p>
      </div>
    </div>
  );
}
