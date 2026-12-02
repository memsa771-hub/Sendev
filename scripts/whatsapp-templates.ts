// Submits the app's WhatsApp templates to Meta for approval, then prints their status.
// Usage: npm run whatsapp:templates   (the Templates page in the app has the same button)
import { listTemplates, submitMissingTemplates } from "../app/lib/whatsapp/metaTemplates.ts";

process.loadEnvFile(".env");
const { WHATSAPP_BUSINESS_ACCOUNT_ID: wabaId, WHATSAPP_ACCESS_TOKEN: accessToken } = process.env;
if (!wabaId || !accessToken) {
  console.error("Set WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_ACCESS_TOKEN in .env first.");
  process.exit(1);
}
const creds = { wabaId, accessToken, version: process.env.META_GRAPH_VERSION || "v23.0" };

for (const line of await submitMissingTemplates(creds)) console.log(line);
console.log("\nTemplates on your WhatsApp account:");
for (const t of await listTemplates(creds)) console.log(`  ${t.name} (${t.language}): ${t.status}`);
