import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { listConversations } from "../lib/whatsapp/conversations.server";
import { useT } from "../components/admin";
import { Avatar, Empty, Mfs, PageHead } from "../components/mfs";
import { Reconnecting, useLive } from "../components/live";
import { formatWhen } from "../lib/core/time";
import { getShopTimezone } from "../lib/shopify/shop.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, sessionToken, admin } = await authenticate.admin(request);
  const me = sessionToken?.sub ? `Staff ${sessionToken.sub}` : "Team";
  const mine = new URL(request.url).searchParams.has("mine");
  const [all, timeZone] = await Promise.all([listConversations(session.shop), getShopTimezone(session.shop, admin)]);
  const chats = await db.chat.findMany({ where: { shop: session.shop, assignedTo: { not: null } }, select: { phone: true, assignedTo: true } });
  const owner = (p: string) => chats.find((c) => c.phone === p)?.assignedTo ?? null;
  return { mine, conversations: all.map((c) => ({ ...c, at: formatWhen(c.at, timeZone), owner: owner(c.phone) === me ? "You" : owner(c.phone) })).filter((c) => !mine || c.owner === "You") };
};


export default function Inbox() {
  const t = useT();
  const { conversations, mine } = useLoaderData<typeof loader>();
  const lost = useLive(); // new customer messages appear without reloading
  const navigate = useNavigate();
  const waiting = conversations.filter((c) => c.waiting).length;

  return (
    <s-page heading={t("Inbox")} inlineSize="large">
      <PageHead icon="inbox" title={"Inbox"} sub={"Customer conversations on WhatsApp. You can reply for 24 hours after their last message."} />
      {lost && <Reconnecting />}
      <Mfs>
        <section className="card">
          <div className="card-h">
            <div>
              <h2 className="t">{waiting ? `${waiting} waiting for a reply` : "You're all caught up"}</h2>
              <p className="st">{`${conversations.length} conversation${conversations.length === 1 ? "" : "s"} · updates by itself`}</p>
            </div>
            <div className="seg" role="tablist" aria-label="Show">
              <button type="button" role="tab" aria-selected={!mine} className={mine ? "" : "on"} onClick={() => navigate("/app/inbox")}>All</button>
              <button type="button" role="tab" aria-selected={mine} className={mine ? "on" : ""} onClick={() => navigate("/app/inbox?mine")}>Assigned to me</button>
            </div>
          </div>
          {conversations.length ? (
            <ul className="wa-list">
              {conversations.map((c) => (
                <li key={c.phone} className="wa-item">
                  <Link className="wa-row wa-open chat" to={`/app/inbox/${c.phone}`}>
                    <Avatar name={c.name} size={46} />
                    <span className="wa-main">
                      <span className="wa-top">
                        <b className="wa-who-n" style={{ fontWeight: c.waiting ? 700 : 600 }}>{c.name}</b>
                        {c.order && <span className="wa-ord mono">{c.order}</span>}
                        <span className="wa-type quiet">{c.owner ? c.owner : "Unassigned"}</span>
                      </span>
                      <span className="wa-prev"><span className="wa-txt">{c.preview}</span></span>
                    </span>
                    <span className="wa-side">
                      <span className={`wa-time${c.waiting ? " hot" : ""}`}>{c.at}</span>
                      {c.waiting
                        ? <span className="wa-unread">{c.waitingMinutes < 60 ? `${c.waitingMinutes} min` : `${Math.round(c.waitingMinutes / 60)} h`}</span>
                        : <span className="wa-done">Replied</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={mine ? "Nothing assigned to you" : "No conversations yet"}>
              When a customer writes to your WhatsApp number, or asks to change an order, the conversation shows up here.
            </Empty>
          )}
        </section>
      </Mfs>
    </s-page>
  );
}

