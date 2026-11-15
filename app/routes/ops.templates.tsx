import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { reviewTemplate } from "../whatsapp/templateVersions.server";
import { Badge, PageHead, type Tone } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const rows = await db.templateVersion.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  return { role, rows: rows.map((r) => ({ id: r.id, waba: r.wabaId, name: r.name, language: r.language, status: r.status, reason: r.reason, body: r.body, at: r.createdAt.toISOString() })) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true);
  const form = await request.formData();
  const approve = form.get("intent") === "approve";
  const reason = String(form.get("reason") ?? "").slice(0, 300);
  try {
    await reviewTemplate(String(form.get("id")), approve, reason);
    await audit(actor, approve ? "template_approve" : "template_reject", null, reason);
    return { message: approve ? "Approved and sent to Meta." : "Rejected. The merchant sees your reason." };
  } catch (e) {
    return { message: (e as Error).message };
  }
};

const TONE: Record<string, Tone> = { APPROVED: "yes", PENDING: "hold", REJECTED: "no", FAILED: "no", FLAGGED: "hold" };

export default function OpsTemplates() {
  const { rows, role } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = role !== "full";
  return (
    <>
      <PageHead title="Template review" lede="Edits with risky wording wait here before they reach Meta." />
      {f.data && <div className="toast-ok">{f.data.message}</div>}
      <div className="card">
        <table className="tbl"><thead><tr><th>Template</th><th>Language</th><th>Wording</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td className="mono small">{r.name}<div className="faint">{r.waba}</div></td><td>{r.language}</td><td className="small" dir="auto">{r.body}</td>
              <td><Badge k={TONE[r.status] ?? ""} dot>{r.status.toLowerCase()}</Badge>{r.reason && <div className="small faint">{r.reason}</div>}
                {r.status === "FLAGGED" && (
                  <f.Form method="post" className="stack" style={{ gap: 6, marginTop: 8 }}>
                    <input type="hidden" name="id" value={r.id} />
                    <input className="input" name="reason" placeholder="Reason if rejecting" disabled={ro} aria-label="Reason" />
                    <div className="row">
                      <button className="btn sm" name="intent" value="approve" disabled={ro}>Approve</button>
                      <button className="btn sm" name="intent" value="reject" disabled={ro}>Reject</button>
                    </div>
                  </f.Form>
                )}</td></tr>
          ))}</tbody></table>
        {!rows.length && <div className="empty">No edited templates yet.</div>}
      </div>
    </>
  );
}
