// Background jobs for cart recovery and broadcast campaigns. Both only add rows to the
// send queue; queue.server.ts does the sending, retries and priority ordering.
import db from "../../db.server";
import { unauthenticated } from "../../shopify.server";
import { getConnection } from "../whatsapp/config.server";
import { buildTemplateMessage, buttonPayload, cartDue, cartHours, discountCode, formatMoney, normalizePhone } from "../core/logic";
import { enqueue, PRIORITY } from "../whatsapp/queue.server";
import { getSettings } from "../core/settings.server";
import { getShopName } from "../shopify/shop.server";
import { canMarket } from "../whatsapp/consent.server";
import { getCatalog } from "../core/platform.server";
import { lastInboundAt, sendChat, WINDOW_MS } from "../whatsapp/inbox.server";
import { TEMPLATES } from "../whatsapp/templates";
import { getPhoneInfo, sendMessage } from "../whatsapp/cloudApi.server";
import { hasFeature, planStatus } from "../billing/plans.server";
import { approvedTemplate } from "../whatsapp/library.server";
import { fillParams } from "../whatsapp/library";
import { createCustomerDiscount, recentAbandonedCheckouts, segmentMembersPage } from "../shopify/shopifyOrders.server";

/** Discount (percent setting) and validity in hours for steps 2 and 3; step 1 has no code. */
const STEP_CODE_HOURS = [0, 48, 2];


async function installedShops() {
  const rows = await db.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"] });
  return rows.map((r) => r.shop);
}

// ---------------- Cart recovery ----------------

export async function runCartRecovery(now = new Date()) {
  for (const shop of await installedShops()) {
    try {
      await cartRecoveryForShop(shop, now);
    } catch (e) {
      console.error(`[cart] ${shop}`, e);
    }
  }
}

async function cartRecoveryForShop(shop: string, now: Date) {
  const s = await getSettings(shop);
  const enabled = [s.cartStep1, s.cartStep2, s.cartStep3];
  if (s.suspended || s.killCart || !enabled.some(Boolean) || !(await getConnection(shop)) || !(await hasFeature(shop, "cart"))) return;
  const hours = cartHours(s, await getCatalog("catalog_cart_hours"));

  // Look back far enough for the last reminder step (plus a day), never less than 4 days.
  const lookbackH = Math.max(96, hours[hours.length - 1] + 24);
  const checkouts = await recentAbandonedCheckouts(shop, new Date(now.getTime() - lookbackH * 3_600_000));
  let storeName: string | null = null;

  for (const co of checkouts) {
    const phone = normalizePhone(co.customer?.defaultPhoneNumber?.phoneNumber);
    const reachable = Boolean(
      co.customer && phone && (await canMarket(shop, phone, co.customer.defaultPhoneNumber?.whatsAppMarketingConsent.state)),
    );
    const total = co.totalPriceSet.shopMoney;
    let row = await db.checkout.upsert({
      where: { id: co.id },
      create: {
        id: co.id,
        shop,
        customerId: co.customer?.id,
        customerName: co.customer?.firstName,
        items: co.lineItems.nodes.map((l) => `${l.quantity} x ${l.title}`).join(", ").slice(0, 120) || "your items",
        phone,
        total: Number(total.amount),
        currency: total.currencyCode,
        url: co.abandonedCheckoutUrl,
        abandonedAt: new Date(co.updatedAt),
        // No WhatsApp marketing consent in Shopify = we never message this shopper.
        status: co.completedAt ? "completed" : reachable ? "open" : "skipped",
      },
      update: { total: Number(total.amount), url: co.abandonedCheckoutUrl },
    });

    if (row.status !== "open") continue;
    if (co.completedAt) {
      // Bought anyway: no more reminders. Credit the recovery only if we actually messaged them.
      await db.checkout.update({
        where: { id: row.id },
        data: { status: row.messagesSent ? "recovered" : "completed", completedAt: new Date(co.completedAt) },
      });
      continue;
    }

    // Consent can change mid-sequence (STOP, or unsubscribed in Shopify): re-check before every step.
    if (!reachable) {
      await db.checkout.update({ where: { id: row.id }, data: { status: "skipped" } });
      continue;
    }

    const due = cartDue(row, enabled, now, hours);
    if (due === "lost") {
      await db.checkout.update({ where: { id: row.id }, data: { status: "lost" } });
      continue;
    }
    if (!due) continue;

    // Claim the step first so a slow tick can't send it twice.
    const claimed = await db.checkout.updateMany({
      where: { id: row.id, stepsDone: row.stepsDone },
      data: { stepsDone: due.step + 1 },
    });
    if (claimed.count !== 1 || !due.send) continue;

    storeName ??= await getShopName(shop, (await unauthenticated.admin(shop)).admin);
    row = { ...row, stepsDone: due.step + 1 };
    await sendCartStep(shop, row, due.step, storeName, s);
  }

  // Carts that dropped out of the window without being bought.
  await db.checkout.updateMany({
    where: { shop, status: "open", abandonedAt: { lt: new Date(now.getTime() - 5 * 86_400_000) } },
    data: { status: "lost" },
  });
}

async function sendCartStep(
  shop: string,
  row: { id: string; customerId: string | null; customerName: string | null; phone: string | null; total: number; currency: string; url: string; items: string | null },
  step: number,
  storeName: string,
  s: { cartDiscounts: boolean; cartDiscount2: number; cartDiscount3: number },
) {
  const name = row.customerName || "there";
  const total = formatMoney(String(row.total), row.currency);
  const percent = step === 1 ? s.cartDiscount2 : s.cartDiscount3;
  let code: string | null = null;

  // Discount codes only when the merchant turned them on (off by default); otherwise a plain reminder.
  if (s.cartDiscounts && step > 0 && row.customerId && percent > 0) {
    code = discountCode();
    const ok = await createCustomerDiscount(shop, row.customerId, code, percent, new Date(Date.now() + STEP_CODE_HOURS[step] * 3_600_000));
    if (!ok) code = null; // fall back to a plain reminder
  }

  const params = code
    ? [name, storeName, total, row.items || "your items", code, String(percent), String(STEP_CODE_HOURS[step]), row.url]
    : [name, storeName, total, row.items || "your items", row.url];
  // The customer wrote in the last 24 hours: a normal message is free, so no paid template is needed.
  const last = await lastInboundAt(shop, row.phone!);
  const conn = await getConnection(shop);
  if (last && conn && Date.now() - last.getTime() < WINDOW_MS) {
    const key = code ? "cart_reminder_discount" : "cart_reminder";
    await sendChat(shop, conn, row.phone!, TEMPLATES[key].body.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] ?? ""));
    await db.checkout.update({ where: { id: row.id }, data: { messagesSent: { increment: 1 }, ...(code ? { lastCode: code } : {}) } });
    return;
  }

  const msg = await enqueue({
    shop,
    orderId: row.id,
    orderName: "Cart",
    type: `cart_${step + 1}`,
    template: code ? "cart_reminder_discount" : "cart_reminder",
    priority: PRIORITY.cart,
    toPhone: row.phone!,
    customerName: name,
    params,
  });
  if (msg) {
    await db.checkout.update({ where: { id: row.id }, data: { messagesSent: { increment: 1 }, ...(code ? { lastCode: code } : {}) } });
  }
}

// ---------------- Campaigns ----------------

export async function runCampaigns(now = new Date()) {
  const due = await db.campaign.findMany({ where: { status: "scheduled", sendAt: { lte: now } } });
  for (const c of due) {
    const s = await getSettings(c.shop);
    if (s.suspended || s.killCampaigns || !(await hasFeature(c.shop, "campaigns"))) continue; // stays scheduled until allowed again
    // Protect the merchant's number: hold marketing while Meta rates its quality as low.
    const conn = await getConnection(c.shop);
    const quality = conn ? (await getPhoneInfo(conn))?.quality_rating : null;
    if (quality === "RED") {
      await db.campaign.update({ where: { id: c.id }, data: { sendAt: new Date(now.getTime() + 3_600_000), error: "Held 1h: WhatsApp quality rating is low" } });
      continue;
    }
    const claimed = await db.campaign.updateMany({ where: { id: c.id, status: "scheduled" }, data: { status: "sending" } });
    if (claimed.count !== 1) continue;
    try {
      const recipients = await queueCampaign(c);
      await db.campaign.update({ where: { id: c.id }, data: { status: "sent", recipients } });
    } catch (e) {
      console.error(`[campaign] ${c.id}`, e);
      await db.campaign.update({ where: { id: c.id }, data: { status: "failed", error: String((e as Error)?.message ?? e) } });
    }
  }
}

async function queueCampaign(c: { id: string; shop: string; segmentId: string; libraryTemplateId: string | null; customValues: string }) {
  // Never queue more than the plan's remaining message allowance.
  const plan = await planStatus(c.shop);
  if (!plan.active) throw new Error(`Your ${plan.plan} plan ended. Choose a plan to send campaigns.`);
  let room = plan.limit === null ? Infinity : Math.max(0, plan.limit - plan.used);
  if (room === 0) throw new Error(`Your ${plan.plan} plan's ${plan.limit} messages are used up.`);
  // The template must still be approved on this store's WhatsApp account when the campaign goes out.
  const tpl = c.libraryTemplateId ? await approvedTemplate(c.shop, c.libraryTemplateId, "campaign") : null;
  if (!tpl) throw new Error("This template is no longer available. Create the campaign again with a template from the list.");
  const custom = JSON.parse(c.customValues || "[]") as string[];
  const storeName = await getShopName(c.shop, (await unauthenticated.admin(c.shop)).admin);
  const seen = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const page = await segmentMembersPage(c.shop, c.segmentId, after);
    if (!page) throw new Error("Could not read the segment from Shopify");
    const rows = [];
    for (const m of page.nodes) {
      if (room <= 0) break;
      const phone = normalizePhone(m.defaultPhoneNumber?.phoneNumber);
      if (!phone || seen.has(phone)) continue;
      // Customers without WhatsApp marketing consent are left out automatically.
      if (!(await canMarket(c.shop, phone, m.defaultPhoneNumber?.whatsAppMarketingConsent.state))) continue;
      seen.add(phone);
      room--;
      rows.push(
        {
          shop: c.shop,
          orderId: m.id, // customer GID; unique per campaign via type
          type: `campaign:${c.id}`,
          priority: PRIORITY.campaign,
          toPhone: phone,
          customerName: m.firstName,
          templateName: tpl.name,
          language: tpl.language,
          params: JSON.stringify(fillParams(tpl.vars, { firstName: m.firstName, storeName, storeLink: `https://${c.shop}` }, custom)),
          campaignId: c.id,
        },
      );
    }
    if (rows.length) await db.message.createMany({ data: rows });
    if (!page.pageInfo.hasNextPage || room <= 0) break;
    after = page.pageInfo.endCursor;
  }
  return seen.size;
}


// ---------------- Review requests, some days after shipping ----------------

export async function runReviews(now = new Date()) {
  const shops = await db.shopSettings.findMany({ where: { reviewEnabled: true, suspended: false, killConfirm: false } });
  for (const s of shops) {
    try {
    if (!(await hasFeature(s.shop, "selfservice"))) continue;
    const before = new Date(now.getTime() - s.reviewDelayDays * 86_400_000);
    // There is no delivery event (courier tracking was dropped), so the clock starts when the shipped message went out.
    const shipped = await db.message.findMany({
      where: { shop: s.shop, type: "order_shipped", status: { in: ["sent", "delivered", "read"] }, sentAt: { lte: before, gte: new Date(before.getTime() - 7 * 86_400_000) } },
      take: 100,
    });
    for (const m of shipped) {
      if (!m.orderId) continue;
      await enqueue({
        shop: s.shop,
        orderId: m.orderId,
        orderName: m.orderName ?? "",
        template: "review_request",
        priority: PRIORITY.cart,
        toPhone: m.toPhone,
        customerName: m.customerName ?? "there",
        params: (JSON.parse(m.params) as string[]).slice(0, 3), // name, order, store
        buttons: (id) => [buttonPayload("good", id), buttonPayload("bad", id)],
      });
    }
    } catch (e) {
      console.error(`[reviews] ${s.shop}`, e);
    }
  }
}

// ---------------- Weekly AI digest ----------------

export async function runDigests(now = new Date()) {
  if (now.getUTCDay() !== 1) return; // Mondays
  const { writeDigest } = await import("../ai/ai.server");
  for (const shop of await installedShops()) {
    try {
      if (!(await hasFeature(shop, "ai"))) continue;
      const s = await getSettings(shop);
      if (s.suspended || s.killAi) continue;
      const recent = await db.aiDigest.findFirst({ where: { shop, createdAt: { gte: new Date(now.getTime() - 5 * 86_400_000) } } });
      if (recent) continue;
      const admin = (await unauthenticated.admin(shop)).admin;
      const text = await writeDigest(shop, admin);
      if (!text) continue;
      await db.aiDigest.create({ data: { shop, text } });
      const conn = await getConnection(shop);
      if (conn && s.ownerPhone) {
        const storeName = await getShopName(shop, admin);
        await sendMessage(conn, buildTemplateMessage(s.ownerPhone, "ai_digest", "en", [storeName, text.replace(/\s+/g, " ").slice(0, 900)], []));
      }
    } catch (e) {
      console.error(`[digest] ${shop}`, e);
    }
  }
}

// ---------------- WhatsApp quality rating ----------------

export async function runQualityPoll() {
  for (const shop of await installedShops()) {
    try {
      const conn = await getConnection(shop);
      const info = conn ? await getPhoneInfo(conn) : null;
      if (info?.quality_rating) await db.billingPlan.updateMany({ where: { shop }, data: { quality: info.quality_rating } });
    } catch (e) {
      console.error(`[quality] ${shop}`, e);
    }
  }
}
