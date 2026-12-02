// Adds a starter set of templates to the template library (Ops → Templates) and sends them to Meta on the
// shared WhatsApp account, so Campaigns and Automations have something to pick on a fresh install.
// Usage on the server: run inside the app container (see README). Safe to run again: existing names are skipped.
import { PrismaClient } from "@prisma/client";
import { createTemplate } from "../app/lib/whatsapp/metaTemplates.ts";
import { templateName, validateLibrary, type LibraryInput } from "../app/lib/whatsapp/library.ts";

const STARTERS: LibraryInput[] = [
  {
    title: "Sale announcement",
    category: "MARKETING",
    language: "en",
    body: "Hi {{1}}, our sale is now live at {{2}}! Enjoy {{3}} off on selected items. Shop now at {{4}} before it ends.",
    vars: [{ source: "first_name" }, { source: "store_name" }, { source: "custom", label: "Discount" }, { source: "store_link" }],
    example: ["Ayesha", "MFS Store", "20%", "https://mfs-store.myshopify.com"],
    buttons: [],
    footer: "Reply STOP to unsubscribe",
  },
  {
    title: "New arrivals",
    category: "MARKETING",
    language: "en",
    body: "Hi {{1}}, new arrivals just landed at {{2}}. Take a look at {{3}} and find your next favourite.",
    vars: [{ source: "first_name" }, { source: "store_name" }, { source: "store_link" }],
    example: ["Ayesha", "MFS Store", "https://mfs-store.myshopify.com"],
    buttons: [],
    footer: "Reply STOP to unsubscribe",
  },
  {
    title: "Order follow-up",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, thank you for shopping with {{2}}. We hope you are enjoying order {{3}}. Reply here if you need any help with it.",
    vars: [{ source: "first_name" }, { source: "store_name" }, { source: "order_number" }],
    example: ["Ayesha", "MFS Store", "#1001"],
    buttons: [],
    footer: null,
  },
];

const { WHATSAPP_BUSINESS_ACCOUNT_ID: wabaId, WHATSAPP_ACCESS_TOKEN: accessToken } = process.env;
if (!wabaId || !accessToken) throw new Error("Set WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_ACCESS_TOKEN first.");
const creds = { wabaId, accessToken, version: process.env.META_GRAPH_VERSION || "v23.0" };
const db = new PrismaClient();

for (const t of STARTERS) {
  const errors = validateLibrary(t);
  if (errors.length) throw new Error(`${t.title}: ${errors.join(" ")}`);
  const name = templateName(t.title);
  if (await db.libraryTemplate.findUnique({ where: { name_language: { name, language: t.language } } })) {
    console.log(`${t.title}: already in the library`);
    continue;
  }
  const row = await db.libraryTemplate.create({
    data: {
      ...t, name, vars: JSON.stringify(t.vars), example: JSON.stringify(t.example), buttons: JSON.stringify(t.buttons), createdBy: "starter set",
    },
  });
  let status = "PENDING";
  let reason: string | null = null;
  try {
    status = await createTemplate(creds, { name, category: t.category, language: t.language, body: t.body, example: t.example, quickReplies: t.buttons, footer: t.footer });
  } catch (e) {
    status = /already exists|duplicate/i.test((e as Error).message) ? "PENDING" : "FAILED";
    reason = status === "FAILED" ? (e as Error).message : null;
  }
  await db.libraryTemplateStatus.create({ data: { templateId: row.id, wabaId, status, reason } });
  console.log(`${t.title}: ${status}${reason ? ` (${reason})` : ""}`);
}
await db.$disconnect();
