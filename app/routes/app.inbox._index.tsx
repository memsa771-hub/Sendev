import { useEffect } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigate, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { listConversations } from "../whatsapp/conversations.server";
import { useT } from "../components/admin";
import { Badge, Card, Empty, Mfs } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, sessionToken } = await authenticate.admin(request);
  const me = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  const mine = new URL(request.url).searchParams.has("mine");
  const all = await listConversations(session.shop);
  const chats = await db.chat.findMany({ where: { shop: session.shop, assignedTo: { not: null } }, select: { phone: true, assignedTo: true } });
  const owner = (p: string) => chats.find((c) => c.phone === p)?.assignedTo ?? null;
  return { mine, conversations: all.map((c) => ({ ...c, owner: owner(c.phone) === me ? "You" : owner(c.phone) })).filter((c) => !mine || c.owner === "You") };
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function Inbox() {
  const t = useT();
  const { conversations, mine } = useLoaderData<typeof loader>();
  const { revalidate } = useRevalidator();
  const navigate = useNavigate();
  const waiting = conversations.filter((c) => c.waiting).length;

  useEffect(() => {
    const t = setInterval(revalidate, 15_000); // new customer messages appear without reloading
    return () => clearInterval(t);
  }, [revalidate]);

  return (
    <s-page heading={t("Inbox")}>
      <Mfs>
        <div className="between">
          <p className="muted">Customer messages that need a person. Reply within WhatsApp&apos;s 24-hour window.</p>
          <div className="seg">
            <button type="button" className={mine ? "" : "on"} onClick={() => navigate("/app/inbox")}>All</button>
            <button type="button" className={mine ? "on" : ""} onClick={() => navigate("/app/inbox?mine")}>Assigned to me</button>
          </div>
        </div>
        <Card
          title={waiting ? `${waiting} waiting for a reply` : "You're all caught up"}
          sub={`${conversations.length} conversation${conversations.length === 1 ? "" : "s"} · updates every 15 seconds`}>
          {conversations.length ? (
            <div className="tbl-wrap">
              <table className="tbl hover">
                <tbody>
                  {conversations.map((c) => (
                    <tr key={c.phone} onClick={() => navigate(`/app/inbox/${c.phone}`)}>
                      <td style={{ width: 44, paddingInlineEnd: 0 }}><span className="av">{initials(c.name)}</span></td>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <Link to={`/app/inbox/${c.phone}`} style={{ fontWeight: c.waiting ? 650 : 500 }}>{c.name}</Link>
                          {c.order && <span className="mono small faint">{c.order}</span>}
                        </div>
                        <div className="small faint" style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.preview}</div>
                      </td>
                      <td className="small faint">{c.owner ? `Assigned: ${c.owner}` : "Unassigned"}</td>
                      <td className="r">
                        {c.waiting
                          ? <Badge tone="hold">{c.waitingMinutes < 60 ? `Waiting ${c.waitingMinutes} min` : `Waiting ${Math.round(c.waitingMinutes / 60)} h`}</Badge>
                          : <Badge>Replied</Badge>}
                        <div className="small faint" style={{ marginTop: 4 }}>{when(c.at)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={mine ? "Nothing assigned to you" : "No conversations yet"}>
              When a customer writes to your WhatsApp number, or asks to change an order, the conversation shows up here.
            </Empty>
          )}
        </Card>
      </Mfs>
    </s-page>
  );
}

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
