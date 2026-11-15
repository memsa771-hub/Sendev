import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { planOf } from "../whatsapp/plans.server";
import { PLAN_FEATURES } from "../whatsapp/plans";
import { MONTHLY_QUERIES, ask, validateKey, wallet } from "../whatsapp/ai.server";
import { encrypt } from "../whatsapp/crypto.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { normalizePhone } from "../whatsapp/logic";
import { Empty, val, useT } from "../components/admin";

const CHIPS = ["How are COD confirmations doing this month?", "Which courier should I watch?", "Compare cart recovery with last month"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  if ((await getSettings(session.shop)).killAi || !PLAN_FEATURES[await planOf(session.shop)].includes("ai")) return { locked: true as const };
  const [w, digest, s] = await Promise.all([
    wallet(session.shop),
    db.aiDigest.findFirst({ where: { shop: session.shop }, orderBy: { createdAt: "desc" } }),
    getSettings(session.shop),
  ]);
  return {
    locked: false as const,
    used: w.used,
    limit: MONTHLY_QUERIES,
    resetsAt: w.resetsAt.toISOString(),
    hasOwnKey: !!w.apiKeyEnc,
    digest: digest ? { text: digest.text, at: digest.createdAt.toISOString() } : null,
    ownerPhone: s.ownerPhone ?? "",
  };
};

type Result = { kind: "answer"; answer: string; citations: string[]; asOf: string } | { kind: "message"; ok: boolean; message: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  if ((await getSettings(shop)).killAi || !PLAN_FEATURES[await planOf(shop)].includes("ai")) return { kind: "message", ok: false, message: "AI Command isn't available on this account." };
  const b = (await request.json()) as { intent: string; question?: string; key?: string; phone?: string };

  if (b.intent === "key") {
    const key = String(b.key ?? "").trim();
    if (!key) {
      await db.aiWallet.update({ where: { shop }, data: { apiKeyEnc: null } });
      return { kind: "message", ok: true, message: "Your API key was removed" };
    }
    if (!(await validateKey(key))) return { kind: "message", ok: false, message: "That API key didn't work" };
    await db.aiWallet.update({ where: { shop }, data: { apiKeyEnc: encrypt(key) } });
    return { kind: "message", ok: true, message: "API key saved" };
  }
  if (b.intent === "phone") {
    const phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) return { kind: "message", ok: false, message: "Enter the number with country code" };
    await updateSettings(shop, { ownerPhone: phone });
    return { kind: "message", ok: true, message: "Digest number saved" };
  }
  const question = String(b.question ?? "").trim().slice(0, 500);
  if (!question) return { kind: "message", ok: false, message: "Type a question first" };
  const r = await ask(shop, question);
  return r.ok ? { kind: "answer", answer: r.answer, citations: r.citations, asOf: r.asOf } : { kind: "message", ok: false, message: r.error };
};

export default function AiCommand() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [q, setQ] = useState("");
  const [key, setKey] = useState("");
  const [phone, setPhone] = useState(d.locked ? "" : d.ownerPhone);

  if (d.locked) {
    return (
      <s-page heading={t("AI Command")}>
      <s-paragraph color="subdued">{"Ask questions about your store's results in plain language."}</s-paragraph>
        <s-section>
          <Empty heading="AI Command is on the Business plan" action={<s-button slot="primary-action" variant="primary" href="/app/settings/plan">View plans</s-button>}>
            Ask questions about your WhatsApp results and get answers from your own store data.
          </Empty>
        </s-section>
      </s-page>
    );
  }

  const send = (intent: string, extra: Record<string, string>) => fetcher.submit({ intent, ...extra }, { method: "post", encType: "application/json" });
  const res = fetcher.data;
  const busy = fetcher.state !== "idle";

  return (
    <s-page heading={t("AI Command")}>
      <s-paragraph color="subdued">{"Ask questions about your store's results in plain language."}</s-paragraph>
      <s-section heading="Ask about your store">
        <s-stack gap="base">
          <s-stack direction="inline" gap="small">
            {CHIPS.map((c) => <s-button key={c} variant="tertiary" onClick={() => { setQ(c); send("ask", { question: c }); }}>{c}</s-button>)}
          </s-stack>
          <s-text-field label="Your question" labelAccessibilityVisibility="exclusive" placeholder="Ask about COD, couriers, carts or campaigns" value={q} onInput={(e) => setQ(val(e))} />
          <s-stack direction="inline" justifyContent="end"><s-button variant="primary" loading={busy} disabled={!q.trim()} onClick={() => send("ask", { question: q })}>Ask</s-button></s-stack>
          {res?.kind === "answer" && (
            <s-box padding="base" background="subdued" borderRadius="base">
              <s-stack gap="small">
                <s-paragraph>{res.answer}</s-paragraph>
                <s-text color="subdued">{`${res.citations.join(", ") || "No data lookups"} · data as of ${new Date(res.asOf).toLocaleString()}`}</s-text>
              </s-stack>
            </s-box>
          )}
          {res?.kind === "message" && <s-banner tone={res.ok ? "success" : "critical"}>{res.message}</s-banner>}
        </s-stack>
      </s-section>

      {d.digest && (
        <s-section heading="Latest weekly digest">
          <s-paragraph>{d.digest.text}</s-paragraph>
          <s-text color="subdued">{new Date(d.digest.at).toLocaleDateString()}</s-text>
        </s-section>
      )}

      <s-section heading="Usage" slot="aside">
        <s-stack gap="small">
          <s-progress value={(d.used / d.limit) * 100} max={100} accessibilityLabel="Queries used" />
          <s-text color="subdued">{d.hasOwnKey ? "Using your own API key, so there's no limit" : `${d.used} of ${d.limit} queries · resets ${new Date(d.resetsAt).toLocaleDateString()}`}</s-text>
        </s-stack>
      </s-section>
      <s-section heading="Your own API key" slot="aside">
        <s-stack gap="small">
          <s-password-field label="Anthropic API key" value={key} placeholder={d.hasOwnKey ? "Saved. Leave empty to remove" : "sk-ant-…"} onInput={(e) => setKey(val(e))} />
          <s-button loading={busy} onClick={() => { send("key", { key }); setKey(""); }}>Save key</s-button>
        </s-stack>
      </s-section>
      <s-section heading="Weekly digest on WhatsApp" slot="aside">
        <s-stack gap="small">
          <s-text-field label="Your WhatsApp number" placeholder="+92 300 1234567" value={phone} onInput={(e) => setPhone(val(e))} />
          <s-button loading={busy} onClick={() => send("phone", { phone })}>Save number</s-button>
        </s-stack>
      </s-section>
    </s-page>
  );
}
