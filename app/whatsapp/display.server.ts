// Optional display currency. Amounts stay in shop currency; this only changes how a total is shown.
let rates: { at: number; usd: Record<string, number> } | null = null;

async function usdRates() {
  if (rates && Date.now() - rates.at < 86_400_000) return rates.usd;
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD");
    const json = (await res.json()) as { rates?: Record<string, number> };
    if (json.rates) rates = { at: Date.now(), usd: json.rates };
  } catch (e) {
    console.error("[fx] rates unavailable", e);
  }
  return rates?.usd ?? null;
}

/** "USD 12.30 (approx.)", or the original text when no conversion is set or possible. */
export async function displayMoney(amount: number, currency: string, target: string, original: string) {
  if (!target || !currency || target === currency) return original;
  const r = await usdRates();
  if (!r?.[currency] || !r[target]) return original;
  const v = (amount / r[currency]) * r[target];
  return `${target} ${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} (approx.)`;
}
