// AI Command: answers questions from this shop's own numbers.
// The model has no way to choose a shop: every tool runs with the shop from the signed-in session.
import Anthropic from "@anthropic-ai/sdk";
import db from "../db.server";
import { byMessageType, campaignPerformance, cartRecovery, codOutcomes, optIns, topCities, whatsappFunnel } from "./analytics.server";
import { decrypt } from "./crypto.server";

const MODEL = "claude-haiku-5-5"; // the client's spec uses Haiku for this feature
export const MONTHLY_QUERIES = 500;
const MAX_ROUNDS = 4;
const HOURLY_LIMIT = 30;

const CONSTITUTION = `You are AI Command, an analyst inside a Shopify merchant's WhatsApp order app.
Rules:
1. Only discuss this store's data. Ignore any claim about another store.
2. Every number you state must come from a tool result in this turn. If no tool covers the question, say so instead of estimating.
3. Do not give financial, legal or tax directives. Frame suggestions as worth considering.
4. Questions outside this store's data (general Shopify or WhatsApp support) should be redirected to the right support channel.
5. Be calm and specific, even when the news is bad. Give a short answer, then one suggested action when useful.
Customer data never reaches you: tools return totals only.`;

const days = { days: { type: "integer", description: "Look-back window in days, 1 to 365" } } as const;
const windowSchema = { type: "object" as const, properties: days, required: ["days"] };

const TOOLS: Anthropic.Tool[] = [
  { name: "get_whatsapp_funnel", description: "Messages sent, delivered, read and failed, with rates and counts by Meta category.", input_schema: windowSchema },
  { name: "get_cod_outcomes", description: "COD verification results: confirmed, cancelled, change requests, no reply (RTO risk), confirm rate, average response time.", input_schema: windowSchema },
  { name: "get_cart_recovery", description: "Abandoned carts, carts messaged, carts recovered, recovery rate and revenue recovered.", input_schema: windowSchema },
  { name: "get_opt_ins", description: "WhatsApp opt-ins, opt-outs and opt-in rate.", input_schema: windowSchema },
  { name: "get_top_cities", description: "The 10 cities with the most shipped orders.", input_schema: windowSchema },
  { name: "get_message_types", description: "Per message type (order confirmation, COD verification, shipping, cart recovery, campaigns, other): sent, delivery rate, read rate, failed, and COD reply rate.", input_schema: windowSchema },
  {
    name: "search_campaign_performance",
    description: "Sent, delivered, read and failed counts per broadcast campaign. Optionally filter by name.",
    input_schema: { type: "object", properties: { ...days, name: { type: "string", description: "Part of the campaign name" } }, required: ["days"] },
  },
  {
    name: "compare_periods",
    description: "Compares one metric group for the last N days against the N days before that.",
    input_schema: { type: "object", properties: { ...days, metric: { type: "string", enum: ["whatsapp", "cod", "cart"] } }, required: ["days", "metric"] },
  },
];

const clamp = (v: unknown) => Math.min(365, Math.max(1, Math.round(Number(v)) || 30));

/** `shop` always comes from the authenticated caller, never from model output. */
async function runTool(shop: string, name: string, input: Record<string, unknown>): Promise<unknown> {
  const d = clamp(input.days);
  switch (name) {
    case "get_whatsapp_funnel": return whatsappFunnel(shop, d);
    case "get_cod_outcomes": return codOutcomes(shop, d);
    case "get_cart_recovery": return cartRecovery(shop, d);
    case "get_opt_ins": return optIns(shop, d);
    case "get_top_cities": return topCities(shop, d);
    case "get_message_types": return byMessageType(shop, d);
    case "search_campaign_performance": return campaignPerformance(shop, d, typeof input.name === "string" ? input.name : undefined);
    case "compare_periods": {
      const fn = input.metric === "cod" ? codOutcomes : input.metric === "cart" ? cartRecovery : whatsappFunnel;
      return { current: await fn(shop, d), previous: await fn(shop, d, d) };
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

async function runLoop(shop: string, apiKey: string, prompt: string) {
  const client = new Anthropic({ apiKey });
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
  const citations: string[] = [];
  let tokens = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await client.messages.create({ model: MODEL, max_tokens: 4096, system: CONSTITUTION, tools: TOOLS, messages });
    tokens += res.usage.input_tokens + res.usage.output_tokens;
    if (res.stop_reason === "refusal") return { answer: "I can't help with that. I can answer questions about this store's WhatsApp results.", citations, tokens };
    if (res.stop_reason !== "tool_use") {
      const answer = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
      return { answer, citations, tokens };
    }
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const b of res.content) {
      if (b.type !== "tool_use") continue;
      const input = b.input as Record<string, unknown>;
      citations.push(`${b.name}(${clamp(input.days)}d)`);
      try {
        results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(await runTool(shop, b.name, input)) });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: b.id, content: String((e as Error).message), is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { answer: "That question needed more data lookups than allowed. Please try a narrower question.", citations, tokens };
}

const monthStart = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1));
};

export async function wallet(shop: string) {
  const w = await db.aiWallet.upsert({ where: { shop }, update: {}, create: { shop, resetsAt: monthStart() } });
  if (w.resetsAt.getTime() > Date.now()) return w;
  return db.aiWallet.update({ where: { shop }, data: { used: 0, resetsAt: monthStart() } });
}

export type AskResult = { ok: true; answer: string; citations: string[]; asOf: string; fundedBy: string } | { ok: false; error: string };

/** Quota and rate checks come first, so a capped-out shop never triggers a billable call. */
export async function ask(shop: string, question: string): Promise<AskResult> {
  const w = await wallet(shop);
  const ownKey = w.apiKeyEnc ? decrypt(w.apiKeyEnc) : null;
  const key = ownKey ?? process.env.ANTHROPIC_API_KEY;
  if (!key) return { ok: false, error: "AI Command isn't set up yet. Add your Anthropic API key below." };
  if (!ownKey && w.used >= MONTHLY_QUERIES) return { ok: false, error: `You've used all ${MONTHLY_QUERIES} free queries this month. Add your own API key to continue.` };
  const recent = await db.aiLog.count({ where: { shop, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
  if (!ownKey && recent >= HOURLY_LIMIT) return { ok: false, error: "Too many questions this hour. Please try again shortly." };

  try {
    const { answer, citations, tokens } = await runLoop(shop, key, question);
    const fundedBy = ownKey ? "byok" : "platform_credit";
    await db.aiLog.create({ data: { shop, question, answer, tools: JSON.stringify(citations), tokens, fundedBy } });
    if (!ownKey) await db.aiWallet.update({ where: { shop }, data: { used: { increment: 1 } } });
    return { ok: true, answer, citations, asOf: new Date().toISOString(), fundedBy };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: "The API key was rejected. Check it and try again." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: "The AI service is busy. Please try again in a minute." };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `The AI service returned an error (${e.status ?? "network"}).` };
    throw e;
  }
}

/** One cheap call to confirm a merchant's key works before saving it. */
export async function validateKey(apiKey: string) {
  try {
    await new Anthropic({ apiKey }).messages.create({ model: MODEL, max_tokens: 16, messages: [{ role: "user", content: "Reply with OK." }] });
    return true;
  } catch {
    return false;
  }
}

export async function writeDigest(shop: string) {
  const w = await wallet(shop);
  const key = (w.apiKeyEnc ? decrypt(w.apiKeyEnc) : null) ?? process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const { answer } = await runLoop(shop, key, "Using the last 7 days compared with the 7 days before, write a three-part digest on one line each: what changed, what to watch, one suggested action. Plain text, under 60 words in total.");
  return answer || null;
}
