import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature, requiredPlan } from "../lib/billing/plans.server";
import { ask, freeQuestions, wallet } from "../lib/ai/ai.server";
import { PROVIDERS, PROVIDER_ORDER, isProvider, platformKey, validateKey } from "../lib/ai/aiProviders.server";
import { detectProvider } from "../lib/ai/aiKeys";
import { encrypt } from "../lib/core/crypto.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { normalizePhone } from "../lib/core/logic";
import { val, useT } from "../components/admin";
import { Empty, PageHead, Section, StatList } from "../components/mfs";
import { dayLabel } from "../components/ui";

const CHIPS = [
  "How are COD confirmations doing this month?",
  "What were my sales and best sellers in the last 30 days?",
  "How do I turn on cart recovery?",
  "What plan am I on and how many messages are left?",
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  if (s.killAi) return { locked: true as const };
  const [w, digestOn] = await Promise.all([wallet(session.shop), hasFeature(session.shop, "ai")]);
  const digest = digestOn ? await db.aiDigest.findFirst({ where: { shop: session.shop }, orderBy: { createdAt: "desc" } }) : null;
  const free = platformKey();
  return {
    locked: false as const,
    used: w.used,
    limit: await freeQuestions(session.shop),
    ownKey: w.apiKeyEnc && isProvider(w.provider) ? PROVIDERS[w.provider].label : null,
    freeAvailable: Boolean(free),
    providers: PROVIDER_ORDER.map((p) => ({ id: p, label: PROVIDERS[p].label, hint: PROVIDERS[p].keyHint })),
    digestOn,
    digest: digest ? { text: digest.text, at: digest.createdAt.toISOString() } : null,
    ownerPhone: s.ownerPhone ?? "",
  };
};

type Result =
  | { kind: "answer"; answer: string; citations: string[]; asOf: string; provider: string }
  | { kind: "message"; ok: boolean; message: string; needKey?: boolean };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  if ((await getSettings(shop)).killAi) return { kind: "message", ok: false, message: "AI Command isn't available on this account." };
  const b = (await request.json()) as { intent: string; question?: string; key?: string; provider?: string; phone?: string };

  if (b.intent === "key") {
    const key = String(b.key ?? "").trim();
    await wallet(shop);
    if (!key) {
      await db.aiWallet.update({ where: { shop }, data: { apiKeyEnc: null, provider: null } });
      return { kind: "message", ok: true, message: "Your API key was removed" };
    }
    const provider = isProvider(b.provider) ? b.provider : detectProvider(key);
    if (!provider) return { kind: "message", ok: false, message: "Choose which company the key is from" };
    if (!(await validateKey(provider, key))) return { kind: "message", ok: false, message: `That ${PROVIDERS[provider].label} key didn't work` };
    await db.aiWallet.update({ where: { shop }, data: { apiKeyEnc: encrypt(key), provider } });
    return { kind: "message", ok: true, message: `${PROVIDERS[provider].label} key saved` };
  }
  if (b.intent === "phone") {
    if (!(await hasFeature(shop, "ai"))) return { kind: "message", ok: false, message: `The weekly digest is on the ${await requiredPlan("ai")} plan` };
    const phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) return { kind: "message", ok: false, message: "Enter the number with country code" };
    await updateSettings(shop, { ownerPhone: phone });
    return { kind: "message", ok: true, message: "Digest number saved" };
  }
  const question = String(b.question ?? "").trim().slice(0, 500);
  if (!question) return { kind: "message", ok: false, message: "Type a question first" };
  const r = await ask(shop, question, admin);
  return r.ok
    ? { kind: "answer", answer: r.answer, citations: r.citations, asOf: r.asOf, provider: r.provider }
    : { kind: "message", ok: false, message: r.error, needKey: r.needKey };
};

/** **bold** inside a line, rendered as text (never as HTML). */
function Inline({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part))}</>;
}

/** Shows the AI's answer with paragraphs, bullet and numbered lists, headings and bold, from simple Markdown. */
function Answer({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}><Inline text={it} /></li>);
    blocks.push(list.ordered ? <ol key={blocks.length} style={{ margin: "0 0 8px", paddingInlineStart: 20 }}>{items}</ol> : <ul key={blocks.length} style={{ margin: "0 0 8px", paddingInlineStart: 20 }}>{items}</ul>);
    list = null;
  };
  // Models sometimes run numbered steps into one line ("... 1. Open ... 2. Open"); put each on its own line.
  const lines = text.replace(/\s(\d+)\.\s(?=\*\*|[A-Z])/g, "\n$1. ").split("\n");
  for (const raw of lines) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)/.exec(line);
    const num = /^\d+[.)]\s+(.*)/.exec(line);
    if (bullet || num) {
      const ordered = Boolean(num);
      if (list && list.ordered !== ordered) flush();
      list = list ?? { ordered, items: [] };
      list.items.push((bullet ?? num)![1]);
      continue;
    }
    flush();
    if (!line || /^-{3,}$/.test(line)) continue;
    const heading = /^#{1,6}\s+(.*)/.exec(line);
    blocks.push(heading
      ? <p key={blocks.length} style={{ margin: "4px 0 6px", fontWeight: 600 }}><Inline text={heading[1].replace(/\*\*/g, "")} /></p>
      : <p key={blocks.length} style={{ margin: "0 0 8px" }}><Inline text={line} /></p>);
  }
  flush();
  return <div style={{ lineHeight: 1.5 }}>{blocks}</div>;
}

export default function AiCommand() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [q, setQ] = useState("");
  const [key, setKey] = useState("");
  const [provider, setProvider] = useState("");
  const [phone, setPhone] = useState(d.locked ? "" : d.ownerPhone);

  if (d.locked) {
    return (
      <s-page heading={t("AI Command")}>
        <PageHead icon="spark" title={"AI Command"} sub=<>Ask questions about your store and this app in plain language.</> />
        <Section flush>
          <Empty title="AI Command is turned off for this store">Contact support if you&apos;d like it turned back on.</Empty>
        </Section>
      </s-page>
    );
  }

  const send = (intent: string, extra: Record<string, string>) => fetcher.submit({ intent, ...extra }, { method: "post", encType: "application/json" });
  const res = fetcher.data;
  const busy = fetcher.state !== "idle";
  const left = Math.max(0, d.limit - d.used);
  const outOfFree = !d.ownKey && (left === 0 || !d.freeAvailable);
  const guessed = detectProvider(key);
  const chosen = provider || guessed || "";
  const hint = d.providers.find((p) => p.id === chosen)?.hint ?? "Paste your API key";

  return (
    <s-page heading={t("AI Command")}>
      <PageHead icon="spark" title={"AI Command"} sub=<>Ask about your store&apos;s results, your sales, or how to use this app.</> />

      {outOfFree && (
        <s-banner tone="warning" heading={d.freeAvailable ? `You've used all ${d.limit} free questions` : "Add your own API key to start"}>
          Add an API key from Claude, OpenAI or Gemini under “Your own API key” to keep using AI Command. Your AI company bills you directly.
        </s-banner>
      )}

      <Section heading="Ask about your store" sub="Answers use your live store data and the app guide">
        <s-stack gap="base">
          <s-stack direction="inline" gap="small">
            {CHIPS.map((c) => (
              <button key={c} type="button" className="chip" disabled={outOfFree} style={outOfFree ? { opacity: 0.5, cursor: "default" } : undefined}
                onClick={() => { setQ(c); send("ask", { question: c }); }}>{c}</button>
            ))}
          </s-stack>
          <s-text-field label="Your question" labelAccessibilityVisibility="exclusive" placeholder="Ask about COD, sales, carts, campaigns, or how to set something up"
            value={q} onInput={(e) => setQ(val(e))} />
          <s-stack direction="inline" justifyContent="end">
            <s-button variant="primary" loading={busy} disabled={!q.trim() || outOfFree} onClick={() => send("ask", { question: q })}>Ask</s-button>
          </s-stack>
          {res?.kind === "answer" && (
            <s-box padding="base" background="subdued" borderRadius="base">
              <s-stack gap="small">
                <Answer text={res.answer} />
                <s-text color="subdued">{`${res.citations.join(", ") || "From the app guide"} · ${res.provider} · ${new Date(res.asOf).toLocaleString()}`}</s-text>
              </s-stack>
            </s-box>
          )}
          {res?.kind === "message" && <s-banner tone={res.ok ? "success" : "critical"}>{res.message}</s-banner>}
        </s-stack>
      </Section>

      {d.digest && (
        <Section heading="Latest weekly digest" sub={dayLabel(d.digest.at, true)}>
          <s-paragraph>{d.digest.text}</s-paragraph>
        </Section>
      )}

      <Section heading="Usage" sub={d.ownKey ? "No limit with your own key" : "Free questions included with your plan"} slot="aside">
        {d.ownKey ? (
          <s-text color="subdued">{`Using your own ${d.ownKey} key, so there's no limit. Your AI company bills you directly.`}</s-text>
        ) : (
          <>
            <StatList rows={[["Free questions used", `${d.used} of ${d.limit}`], ["Left", left]]} />
            {(() => {
              const pct = (Math.min(d.used, d.limit) / d.limit) * 100;
              return (
                <div className={`meter${pct >= 100 ? " full" : pct >= 80 ? " warn" : ""}`} role="progressbar" aria-label="Free questions used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              );
            })()}
          </>
        )}
      </Section>

      <Section heading="Your own API key" sub="Optional until your free questions run out" slot="aside">
        <s-stack gap="small">
          <s-paragraph color="subdued">Use a key from any of these.</s-paragraph>
          <s-select label="AI company" value={chosen} onChange={(e) => setProvider(val(e))}>
            <s-option value="">Choose…</s-option>
            {d.providers.map((p) => <s-option key={p.id} value={p.id}>{p.label}</s-option>)}
          </s-select>
          <s-password-field label="API key" value={key} placeholder={d.ownKey ? "Saved. Leave empty and save to remove" : hint} onInput={(e) => setKey(val(e))} />
          <s-button loading={busy} onClick={() => { send("key", { key, provider: chosen }); setKey(""); setProvider(""); }}>
            {key || !d.ownKey ? "Save key" : "Remove key"}
          </s-button>
          {d.ownKey && <s-text color="subdued">{`Saved: ${d.ownKey}`}</s-text>}
        </s-stack>
      </Section>

      {d.digestOn && (
        <Section heading="Weekly digest on WhatsApp" sub="A short summary of your week, sent to you" slot="aside">
          <s-stack gap="small">
            <s-text-field label="Your WhatsApp number" placeholder="+92 300 1234567" value={phone} onInput={(e) => setPhone(val(e))} />
            <s-button loading={busy} onClick={() => send("phone", { phone })}>Save number</s-button>
          </s-stack>
        </Section>
      )}
    </s-page>
  );
}
