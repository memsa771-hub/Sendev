// One tool-calling loop for AI Command, on Claude (Anthropic), OpenAI or Gemini.
// The platform's allowance always runs on Claude (ANTHROPIC_API_KEY); a merchant's own key can be from any of the three.
// The model only ever chooses tools and their arguments: the caller runs each tool for the signed-in shop.
import Anthropic from "@anthropic-ai/sdk";

import type { Provider } from "./aiKeys";
export { detectProvider, type Provider } from "./aiKeys";

export const PROVIDERS: Record<Provider, { label: string; keyEnv: string; modelEnv: string; model: string; keyHint: string }> = {
  anthropic: { label: "Claude (Anthropic)", keyEnv: "ANTHROPIC_API_KEY", modelEnv: "AI_ANTHROPIC_MODEL", model: "claude-haiku-4-5", keyHint: "sk-ant-…" },
  openai: { label: "ChatGPT (OpenAI)", keyEnv: "OPENAI_API_KEY", modelEnv: "AI_OPENAI_MODEL", model: "gpt-6-luna", keyHint: "sk-…" },
  gemini: { label: "Gemini (Google)", keyEnv: "GEMINI_API_KEY", modelEnv: "AI_GEMINI_MODEL", model: "gemini-3.6-flash", keyHint: "AIza… or AQ.…" },
};
export const PROVIDER_ORDER: Provider[] = ["anthropic", "openai", "gemini"];
export const isProvider = (v: unknown): v is Provider => typeof v === "string" && v in PROVIDERS;

type Env = Record<string, string | undefined>;
export const modelFor = (p: Provider, env: Env = process.env) => env[PROVIDERS[p].modelEnv] || PROVIDERS[p].model;

/** The platform's own AI: Claude, on ANTHROPIC_API_KEY. */
export function platformKey(env: Env = process.env): { provider: Provider; key: string } | null {
  return env.ANTHROPIC_API_KEY ? { provider: "anthropic", key: env.ANTHROPIC_API_KEY } : null;
}

/** USD per 1M tokens [input, output] for the platform's Claude models, to show what AI Command costs us. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-4-5": [1, 5],
  "claude-haiku-5-5": [0.1, 0.5],
};
export const aiCostUsd = (model: string | null, input: number, output: number) => {
  const p = PRICES[model ?? ""] ?? PRICES["claude-haiku-4-5"];
  return (input * p[0] + output * p[1]) / 1_000_000;
};

/** A provider error, sorted into what the merchant can act on. */
export class AiError extends Error {
  constructor(public kind: "auth" | "rate" | "other", message: string, public status?: number) {
    super(message);
  }
}

export type ToolDef = { name: string; description: string; parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] } };
type RunTool = (name: string, input: Record<string, unknown>) => Promise<unknown>;
export type AgentResult = { answer: string; citations: string[]; inputTokens: number; outputTokens: number; model: string };
type AgentInput = { provider: Provider; key: string; system: string; tools: ToolDef[]; prompt: string; runTool: RunTool; maxRounds: number; cite: (name: string, input: Record<string, unknown>) => string };

const TOO_MANY = "That question needed more data lookups than allowed. Please try a narrower question.";

/** Runs one tool and returns its result as text for the model. Errors go back to the model, not the merchant. */
async function toolText(run: RunTool, name: string, input: Record<string, unknown>) {
  try {
    return { text: JSON.stringify(await run(name, input)), error: false };
  } catch (e) {
    return { text: String((e as Error).message), error: true };
  }
}

const REQUEST_TIMEOUT_MS = 90_000; // Gemini's thinking models can take 20-30 s per request

async function postJson(url: string, headers: Record<string, string>, body: unknown) {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    const timedOut = (e as Error).name === "TimeoutError";
    throw new AiError(timedOut ? "rate" : "other", timedOut ? "The AI service took too long to answer" : String((e as Error).message));
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string; status?: string } };
  if (!res.ok) {
    const msg = json.error?.message ?? `HTTP ${res.status}`;
    const auth = res.status === 401 || res.status === 403 || /api[_ ]?key/i.test(msg);
    // 503 "high demand" is a busy service, like 429: worth a retry later, not a broken key.
    throw new AiError(auth ? "auth" : res.status === 429 || res.status === 503 ? "rate" : "other", msg, res.status);
  }
  return json;
}

// ---------- Claude (Anthropic) ----------

async function runAnthropic(a: AgentInput): Promise<AgentResult> {
  const client = new Anthropic({ apiKey: a.key });
  const tools: Anthropic.Tool[] = a.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: a.prompt }];
  const citations: string[] = [];
  const model = modelFor("anthropic");
  const used = { inputTokens: 0, outputTokens: 0, model };
  try {
    for (let round = 0; round < a.maxRounds; round++) {
      const res = await client.messages.create({ model, max_tokens: 4096, system: a.system, ...(tools.length ? { tools } : {}), messages });
      used.inputTokens += res.usage.input_tokens + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0);
      used.outputTokens += res.usage.output_tokens;
      if (res.stop_reason === "refusal") return { answer: "I can't help with that. I can answer questions about this store and this app.", citations, ...used };
      if (res.stop_reason !== "tool_use") {
        return { answer: res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim(), citations, ...used };
      }
      messages.push({ role: "assistant", content: res.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const b of res.content) {
        if (b.type !== "tool_use") continue;
        const input = (b.input ?? {}) as Record<string, unknown>;
        citations.push(a.cite(b.name, input));
        const out = await toolText(a.runTool, b.name, input);
        results.push({ type: "tool_result", tool_use_id: b.id, content: out.text, is_error: out.error });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError("auth", e.message, e.status);
    if (e instanceof Anthropic.RateLimitError) throw new AiError("rate", e.message, 429);
    if (e instanceof Anthropic.APIError) throw new AiError("other", e.message, e.status);
    throw e;
  }
  return { answer: TOO_MANY, citations, ...used };
}

// ---------- OpenAI (Chat Completions; tools need reasoning_effort "none" on current models) ----------

type OaiToolCall = { id: string; function: { name: string; arguments: string } };
type OaiMessage = { role: string; content: string | null; tool_calls?: OaiToolCall[]; tool_call_id?: string };

async function runOpenAI(a: AgentInput): Promise<AgentResult> {
  const tools = a.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const messages: OaiMessage[] = [{ role: "system", content: a.system }, { role: "user", content: a.prompt }];
  const citations: string[] = [];
  const used = { inputTokens: 0, outputTokens: 0, model: modelFor("openai") };
  for (let round = 0; round < a.maxRounds; round++) {
    const json = (await postJson("https://api.openai.com/v1/chat/completions", { Authorization: `Bearer ${a.key}` }, {
      model: used.model, messages, ...(tools.length ? { tools } : {}), reasoning_effort: "none", max_completion_tokens: 2048,
    })) as { choices?: { message: OaiMessage }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    used.inputTokens += json.usage?.prompt_tokens ?? 0;
    used.outputTokens += json.usage?.completion_tokens ?? 0;
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new AiError("other", "Empty reply from OpenAI");
    if (!msg.tool_calls?.length) return { answer: (msg.content ?? "").trim(), citations, ...used };
    messages.push({ role: "assistant", content: msg.content, tool_calls: msg.tool_calls });
    for (const c of msg.tool_calls) {
      let input: Record<string, unknown> = {};
      try { input = JSON.parse(c.function.arguments || "{}"); } catch { /* bad JSON from the model: run with no arguments */ }
      citations.push(a.cite(c.function.name, input));
      const out = await toolText(a.runTool, c.function.name, input);
      messages.push({ role: "tool", tool_call_id: c.id, content: out.text });
    }
  }
  return { answer: TOO_MANY, citations, ...used };
}

// ---------- Gemini (Interactions API; the conversation is kept by Google via previous_interaction_id) ----------

type GeminiStep = { type?: string; id?: string; name?: string; arguments?: Record<string, unknown> } & Record<string, unknown>;

/** Every piece of text in the reply, skipping function calls and the model's internal thoughts. */
function geminiText(json: Record<string, unknown>): string {
  if (typeof json.output_text === "string") return json.output_text;
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    const o = v as Record<string, unknown>;
    if (o.type === "function_call" || o.type === "thought" || o.thought === true) return;
    if (typeof o.text === "string") out.push(o.text);
    for (const [k, child] of Object.entries(o)) if (k !== "text" && k !== "usage") walk(child);
  };
  walk(json.steps ?? json.outputs ?? []);
  return out.join("\n").trim();
}

async function runGemini(a: AgentInput): Promise<AgentResult> {
  const tools = a.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters }));
  const headers = { "x-goog-api-key": a.key };
  const citations: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  const url = "https://generativelanguage.googleapis.com/v1beta/interactions";
  // The main model may be overloaded (503); then the whole question moves to the fallback model.
  const fallback = process.env.AI_GEMINI_FALLBACK_MODEL ?? "gemini-3.8-flash";
  let model = modelFor("gemini");
  // The rules go with the question so they apply whether or not the API reads a separate system field.
  let body: Record<string, unknown> = { model, input: `${a.system}\n\nMerchant's question: ${a.prompt}`, ...(tools.length ? { tools } : {}) };
  for (let round = 0; round < a.maxRounds; round++) {
    type Reply = Record<string, unknown> & { id?: string; steps?: GeminiStep[]; usage?: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number; totalTokens?: number } };
    let json: Reply;
    try {
      json = (await postJson(url, headers, body)) as Reply;
    } catch (e) {
      if (!(round === 0 && e instanceof AiError && e.status === 503 && fallback && fallback !== model)) throw e;
      model = fallback;
      body = { ...body, model };
      json = (await postJson(url, headers, body)) as Reply;
    }
    const u = json.usage ?? {};
    // Gemini may report only a total: then it all counts as input.
    if (u.total_input_tokens !== undefined || u.total_output_tokens !== undefined) {
      inputTokens += u.total_input_tokens ?? 0;
      outputTokens += u.total_output_tokens ?? 0;
    } else inputTokens += u.total_tokens ?? u.totalTokens ?? 0;
    const calls = (json.steps ?? []).filter((s) => s.type === "function_call" && s.name);
    if (!calls.length) return { answer: geminiText(json), citations, inputTokens, outputTokens, model };
    const results = [];
    for (const c of calls) {
      const input = c.arguments ?? {};
      citations.push(a.cite(c.name!, input));
      const out = await toolText(a.runTool, c.name!, input);
      results.push({ type: "function_result", name: c.name, call_id: c.id, result: [{ type: "text", text: out.text }] });
    }
    body = { model, previous_interaction_id: json.id, input: results, ...(tools.length ? { tools } : {}) };
  }
  return { answer: TOO_MANY, citations, inputTokens, outputTokens, model };
}

const RUNNERS: Record<Provider, (a: AgentInput) => Promise<AgentResult>> = { anthropic: runAnthropic, openai: runOpenAI, gemini: runGemini };

export function runAgent(a: AgentInput): Promise<AgentResult> {
  return RUNNERS[a.provider](a);
}

/** One cheap call to confirm a key works before saving it. */
export async function validateKey(provider: Provider, key: string): Promise<boolean> {
  try {
    const r = await runAgent({ provider, key, system: "Reply with OK.", tools: [], prompt: "OK?", maxRounds: 1, runTool: async () => null, cite: (n) => n });
    return typeof r.answer === "string";
  } catch {
    return false;
  }
}
