// AI key helpers shared by server and browser code (no server imports).
export type Provider = "anthropic" | "openai" | "gemini";

/** Which company a key belongs to, from its prefix. Null when it can't be told. */
export function detectProvider(key: string): Provider | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("AIza") || k.startsWith("AQ.")) return "gemini"; // classic and newer Google AI Studio keys
  if (k.startsWith("sk-")) return "openai";
  return null;
}
