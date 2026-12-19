// Background jobs for cart recovery and broadcast campaigns. Both only add rows to the
// send queue; queue.server.ts does the sending, retries and priority ordering.
import db from "../../db.server";
import { unauthenticated } from "../../shopify.server";
import { getConnection } from "../whatsapp/config.server";
import { buildTemplateMessage, buttonPayload, cartDue, cartHours, discountCode, formatMoney, normalizePhone } from "../core/logic";
import { enqueue, PRIORITY, processQueue } from "../whatsapp/queue.server";
import { getSettings } from "../core/settings.server";
import { getShopName } from "../shopify/shop.server";
import { canMarket } from "../whatsapp/consent.server";
import { cancelUnsent } from "./campaigns.server";
import { getCatalog, logJob } from "../core/platform.server";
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

/** Stores a job keeps failing for (e.g. a deleted store whose access token no longer works). */
const failing = new Map<string, { fails: number; until: number }>();
const REST_MS = 6 * 3_600_000;

/**
 * Runs a job for each store. One store's error never stops the others; after three failures in a row the store
 * rests for six hours instead of being tried every few minutes. Errors are thrown together at the end, so the
 * job shows as failed under Ops > Health.
 */
async function forEachShop(job: string, shops: string[], fn: (shop: string) => Promise<unknown>) {
  const errors: string[] = [];
  for (const shop of shops) {
    const key = `${job}|${shop}`;
    const f = failing.get(key);
    if (f && f.until > Date.now()) continue;
    try {
      await fn(shop);
      failing.delete(key);
    } catch (e) {
      const fails = (f?.fails ?? 0) + 1;
      failing.set(key, { fails, until: fails >= 3 ? Date.now() + REST_MS : 0 });
      // A thrown Response (Shopify refusing the store's token) has no message.
      const text = e instanceof Response ? `Shopify answered ${e.status}` : String((e as Error)?.message ?? e);
      errors.push(`${shop}: ${text}`);
    }
  }
  if (errors.length) throw new Error(errors.join(" | "));
}

// ---------------- Cart recovery ----------------

export async function runCartRecovery(now = new Date()) {
  await forEachShop("cart_recovery", await installedShops(), (shop) => cartRecoveryForShop(shop, now));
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
  const errors: string[] = [];

  for (const co of checkouts) {
    try {
      await oneCheckout(co);
    } catch (e) {
      // One broken checkout must not stop the store's other carts.
      errors.push(`cart ${co.id.split("/").pop()}: ${(e as Error).message}`);
    }
  }

  // Carts that dropped out of the window (the last reminder plus a day) without being bought.
  await db.checkout.updateMany({
    where: { shop, status: "open", abandonedAt: { lt: new Date(now.getTime() - (lookbackH + 24) * 3_600_000) } },
    data: { status: "lost" },
  });
  if (errors.length) throw new Error(errors.slice(0, 3).join("; "));

  async function oneCheckout(co: (typeof checkouts)[number]) {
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
      // The phone number and customer are often filled in after Shopify first reports the checkout.
      update: {
        total: Number(total.amount), url: co.abandonedCheckoutUrl,
        ...(co.customer ? { customerId: co.customer.id, customerName: co.customer.firstName } : {}),
        ...(phone ? { phone } : {}),
      },
    });

    // Skipped earlier (no number, or not signed up for offers) and reachable now.
    if (row.status === "skipped" && reachable && !co.completedAt) {
      row = await db.checkout.update({ where: { id: row.id }, data: { status: "open" } });
    }
    if (row.status !== "open") return;
    if (co.completedAt) {
      // A reminder still waiting in the queue must not go out, and never reached the customer.
      const { count } = await db.message.updateMany({ where: { shop, orderId: row.id, type: { startsWith: "cart_" }, status: "queued" }, data: { status: "cancelled", lastError: "Not sent: the customer placed an order" } });
      const cancelled = count || (await db.message.count({ where: { shop, orderId: row.id, type: { startsWith: "cart_" }, status: "cancelled" } }));
      // Bought anyway: no more reminders. Credit the recovery only if we actually messaged them.
      await db.checkout.update({
        where: { id: row.id },
        data: { status: row.messagesSent > cancelled ? "recovered" : "completed", completedAt: new Date(co.completedAt) },
      });
      return;
    }

    // Consent can change mid-sequence (STOP, or unsubscribed in Shopify): re-check before every step.
    if (!reachable) {
      await db.checkout.update({ where: { id: row.id }, data: { status: "skipped" } });
      return;
    }

    const due = cartDue(row, enabled, now, hours);
    if (due === "lost") {
      await db.checkout.update({ where: { id: row.id }, data: { status: "lost" } });
      return;
    }
    if (!due) return;

    // Claim the step first so a slow tick can't send it twice.
    const claimed = await db.checkout.updateMany({
      where: { id: row.id, stepsDone: row.stepsDone },
      data: { stepsDone: due.step + 1 },
    });
    if (claimed.count !== 1 || !due.send) return;

    storeName ??= await getShopName(shop, (await unauthenticated.admin(shop)).admin);
    row = { ...row, stepsDone: due.step + 1 };
    await sendCartStep(shop, row, due.step, storeName, s);
  }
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
    const text = TEMPLATES[key].body.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] ?? "");
    const sent = await sendChat(shop, conn, row.phone!, text).then(() => true, (e) => {
      // e.g. the 24 hours ran out a moment ago: send the approved template instead.
      console.error(`[cart] ${shop} free message`, e);
      return false;
    });
    if (sent) {
      await db.checkout.update({ where: { id: row.id }, data: { messagesSent: { increment: 1 }, ...(code ? { lastCode: code } : {}) } });
      return;
    }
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
    noHold: Boolean(code), // the code runs out soon, so it can't wait for a free window
  });
  if (msg) {
    await db.checkout.update({ where: { id: row.id }, data: { messagesSent: { increment: 1 }, ...(code ? { lastCode: code } : {}) } });
  }
}

// ---------------- Campaigns ----------------

export async function runCampaigns(now = new Date()) {
  const due = await db.campaign.findMany({ where: { status: "scheduled", sendAt: { lte: now } } });
  for (const c of due) {
    try {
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
      const { recipients, note } = await queueCampaign(c);
      // "sending" is also the guard against a campaign cancelled meanwhile.
      await db.campaign.updateMany({ where: { id: c.id, status: "sending" }, data: { status: "sent", recipients, error: note } });
      processQueue().catch(() => {});
    } catch (e) {
      console.error(`[campaign] ${c.id}`, e);
      const error = e instanceof Response ? "Shopify didn't respond. Please create the campaign again." : String((e as Error)?.message ?? e);
      // Only a campaign still sending can fail: one the merchant stopped meanwhile stays stopped.
      await db.campaign.updateMany({ where: { id: c.id, status: "sending" }, data: { status: "failed", error } });
      await logJob("campaign", false, `${c.shop}: ${error}`);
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
  // Continues a campaign that was interrupted (app restarted): customers already queued are not queued again.
  const seen = new Set((await db.message.findMany({ where: { campaignId: c.id }, select: { toPhone: true } })).map((m) => m.toPhone));
  let leftOut = false;
  let after: string | null = null;
  for (;;) {
    const page = await segmentMembersPage(c.shop, c.segmentId, after);
    if (!page) throw new Error("Could not read the segment from Shopify");
    const rows = [];
    for (const m of page.nodes) {
      const phone = normalizePhone(m.defaultPhoneNumber?.phoneNumber);
      if (!phone || seen.has(phone)) continue;
      // Customers without WhatsApp marketing consent are left out automatically.
      if (!(await canMarket(c.shop, phone, m.defaultPhoneNumber?.whatsAppMarketingConsent.state))) continue;
      if (room <= 0) {
        leftOut = true;
        break;
      }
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
    if (rows.length) await db.message.createMany({ data: rows, skipDuplicates: true });
    // Stopped by the merchant while recipients were still being added: undo this page and add no more.
    if ((await db.campaign.findUnique({ where: { id: c.id }, select: { status: true } }))?.status !== "sending") {
      await cancelUnsent(c.shop, c.id);
      break;
    }
    if (!page.pageInfo.hasNextPage || leftOut) break;
    after = page.pageInfo.endCursor;
  }
  return {
    recipients: seen.size,
    note: leftOut ? `Your ${plan.plan} plan's messages ran out, so this campaign went to the first ${seen.size} customers only.` : null,
  };
}

// ---------------- Review requests, some days after shipping ----------------

export async function runReviews(now = new Date()) {
  const shops = await db.shopSettings.findMany({ where: { reviewEnabled: true, suspended: false, killCart: false } });
  await forEachShop("review_requests", shops.map((s) => s.shop), async (shop) => {
    const s = shops.find((x) => x.shop === shop)!;
    if (!(await hasFeature(s.shop, "selfservice"))) return;
    const before = new Date(now.getTime() - s.reviewDelayDays * 86_400_000);
    // There is no delivery event (courier tracking was dropped), so the clock starts when the shipped message went out.
    const shipped = await db.message.findMany({
      where: { shop: s.shop, type: "order_shipped", status: { in: ["sent", "delivered", "read"] }, sentAt: { lte: before, gte: new Date(before.getTime() - 7 * 86_400_000) } },
      orderBy: { sentAt: "asc" },
    });
    const asked = new Set(
      (await db.message.findMany({ where: { shop: s.shop, type: "review_request", orderId: { in: shipped.map((m) => m.orderId!).filter(Boolean) } }, select: { orderId: true } })).map((m) => m.orderId),
    );
    for (const m of shipped) {
      if (!m.orderId || asked.has(m.orderId)) continue;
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
  });
}

// ---------------- Weekly AI digest ----------------

export async function runDigests(now = new Date()) {
  if (now.getUTCDay() !== 1) return; // Mondays
  const { writeDigest } = await import("../ai/ai.server");
  await forEachShop("ai_digest", await installedShops(), async (shop) => {
    if (!(await hasFeature(shop, "ai"))) return;
    const s = await getSettings(shop);
    if (s.suspended || s.killAi) return;
    const recent = await db.aiDigest.findFirst({ where: { shop, createdAt: { gte: new Date(now.getTime() - 5 * 86_400_000) } } });
    if (recent) return;
    const admin = (await unauthenticated.admin(shop)).admin;
    const text = await writeDigest(shop, admin);
    if (!text) return;
    await db.aiDigest.create({ data: { shop, text } });
    const conn = await getConnection(shop);
    if (conn && s.ownerPhone) {
      const storeName = await getShopName(shop, admin);
      await sendMessage(conn, buildTemplateMessage(s.ownerPhone, "ai_digest", "en", [storeName, text.replace(/\s+/g, " ").slice(0, 900)], []));
    }
  });
}

// ---------------- WhatsApp quality rating ----------------

export async function runQualityPoll() {
  await forEachShop("quality_poll", await installedShops(), async (shop) => {
      const conn = await getConnection(shop);
      const info = conn ? await getPhoneInfo(conn) : null;
      if (info?.quality_rating) await db.billingPlan.updateMany({ where: { shop }, data: { quality: info.quality_rating } });
  });
}
