// DB-backed send queue (spec: "message_queue").
// - Lowest priority number first, oldest first within a priority.
// - A row with dependsOnId waits until that row is sent, so a shipping update
//   can never overtake its own order's confirmation.
// - Failed sends retry with backoff; non-retryable Meta errors fail immediately.
// Runs in-process; swap for BullMQ + Redis once there are several app instances.
import { HOLD_MS, accountIssue, holdUntil, isAccountError, recordAccountIssue } from "./accountHealth.server";
import { randomUUID } from "node:crypto";
import db from "../../db.server";
import { getConnection } from "./config.server";
import { sendMessage, sendText, WhatsAppError } from "./cloudApi.server";
import { buildTemplateMessage, followUpAction } from "../core/logic";
import { getSettings } from "../core/settings.server";
import { retryOrderActions, runOrderAction } from "../shopify/orderActions.server";
import { TEMPLATES, type TemplateKey } from "./templates";
import { resolveTemplate } from "./appTemplates.server";
import { getConfig, logJob, runRetention, tracked } from "../core/platform.server";
import { hasFeature, planStatus, sendingBlocked } from "../billing/plans.server";
import { lastInboundAt, WINDOW_MS } from "./inbox.server";
import { canMarketOrder, optedOut } from "./consent.server";

async function windowOpen(shop: string, phone: string) {
  const last = await lastInboundAt(shop, phone);
  return !!last && Date.now() - last.getTime() < WINDOW_MS;
}

export const PRIORITY = { confirmation: 0, shipping: 1, cart: 2, campaign: 3 } as const;
const MAX_ATTEMPTS = 5;
const DONE = ["sent", "delivered", "read", "failed", "cancelled"];

export type EnqueueInput = {
  shop: string;
  orderId: string;
  orderName: string;
  template: TemplateKey;
  /** Row type, unique per (shop, orderId). Defaults to the template key. */
  type?: string;
  priority: number;
  toPhone: string;
  customerName: string;
  params: string[];
  /** Send now even in Cost-saving mode: the message carries a discount code that soon expires. */
  noHold?: boolean;
  /** Wait this long before sending. */
  delayMs?: number;
  city?: string | null;
  dependsOnId?: string | null;
  /** Builds quick-reply payloads once the row id is known. */
  buttons?: (messageId: string) => string[];
};

/** Ops-console kill switch / suspension for the feature a priority tier belongs to. */
export function featureBlocked(
  s: { suspended: boolean; killConfirm: boolean; killCart: boolean; killCampaigns: boolean },
  priority: number,
) {
  if (s.suspended) return true;
  if (priority <= PRIORITY.shipping) return s.killConfirm;
  if (priority === PRIORITY.cart) return s.killCart;
  return s.killCampaigns;
}

/** Adds a message once per (shop, order, template); webhook redeliveries are ignored. */
export async function enqueue(input: EnqueueInput) {
  const settings = await getSettings(input.shop);
  if (featureBlocked(settings, input.priority)) return null;
  // Plan ended or its message allowance is used up: keep a visible record instead of sending.
  const blocked = await sendingBlocked(input.shop);
  if (blocked) {
    await logFailed({ ...input, error: blocked });
    return null;
  }
  // Cost-saving delivery waits a few hours with non-urgent messages: if the customer writes meanwhile, they are free.
  const hold = settings.deliveryPriority === "cost" && !input.noHold && input.priority >= PRIORITY.cart && !(await windowOpen(input.shop, input.toPhone));
  const t = await resolveTemplate(input.shop, input.template);
  const type = input.type ?? input.template;
  const existing = await db.message.findUnique({
    where: { shop_orderId_type: { shop: input.shop, orderId: input.orderId, type } },
  });
  if (existing) return existing;

  try {
    // The id is chosen up front so the button payloads (which carry it) are saved in the same write;
    // otherwise the worker could send the message before its buttons know which row they answer.
    const id = randomUUID();
    return await db.message.create({
      data: {
        id,
        buttonPayloads: input.buttons ? JSON.stringify(input.buttons(id)) : null,
        shop: input.shop,
        orderId: input.orderId,
        orderName: input.orderName,
        type,
        priority: input.priority,
        availableAt: new Date(Date.now() + (hold ? 6 * 3_600_000 : input.delayMs ?? 0)),
        dependsOnId: input.dependsOnId ?? null,
        toPhone: input.toPhone,
        customerName: input.customerName,
        templateName: t.name,
        language: t.language,
        params: JSON.stringify(input.params),
        city: input.city ?? null,
      },
    });
  } catch (e) {
    // P2002 = unique violation: created concurrently by a duplicate webhook
    if ((e as { code?: string })?.code === "P2002") return null;
    throw e;
  }
}

/** Campaigns, cart reminders and rules with an offer template: never sent to a customer who opted out. */
const isOffer = (m: { type: string; pricingCategory: string | null }) =>
  /^(campaign:|cart_)/.test(m.type) || (m.type.startsWith("rule:") && m.pricingCategory === "marketing");

/** A cart reminder as plain text; the one with a discount code has three values more. */
const cartText = (params: string[]) =>
  TEMPLATES[params.length > 5 ? "cart_reminder_discount" : "cart_reminder"].body.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] ?? "");

async function sendOne(id: string) {
  // Atomic claim so two ticks can't send the same row.
  const claimed = await db.message.updateMany({
    where: { id, status: "queued" },
    data: { status: "processing", attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) return;
  const msg = await db.message.findUniqueOrThrow({ where: { id } });

  // Offers: the customer may have replied STOP since the message was queued.
  const offer = isOffer(msg);
  if (offer && ((await optedOut(msg.shop, msg.toPhone)) || (msg.type.startsWith("rule:") && !msg.sentAt && !(await canMarketOrder(msg.shop, msg.toPhone, msg.orderId))))) {
    await db.message.update({ where: { id }, data: { status: "cancelled", lastError: "Not sent: the customer opted out of WhatsApp marketing" } });
    return;
  }

  // A campaign the merchant stopped: even a message that was mid-send or resent doesn't go out.
  if (msg.campaignId && (await db.campaign.findUnique({ where: { id: msg.campaignId }, select: { status: true } }))?.status === "stopped") {
    await db.message.update({ where: { id }, data: { status: "cancelled", lastError: "Not sent: the campaign was stopped" } });
    return;
  }

  // Switched off by support after it was queued: keep it until the feature is back.
  if (featureBlocked(await getSettings(msg.shop), msg.priority)) {
    await db.message.update({ where: { id }, data: { status: "queued", attempts: { decrement: 1 }, availableAt: new Date(Date.now() + 10 * 60_000) } });
    return;
  }

  const conn = await getConnection(msg.shop);
  // The number has an account-level problem (e.g. Meta billing): wait instead of failing every message.
  const hold = conn ? holdUntil(await accountIssue(conn.phoneNumberId)) : null;
  if (hold) {
    await db.message.update({ where: { id }, data: { status: "queued", attempts: { decrement: 1 }, availableAt: hold } });
    return;
  }
  try {
    if (!conn) throw new WhatsAppError("WhatsApp is not connected for this shop", 400);
    const params = JSON.parse(msg.params) as string[];
    const body = buildTemplateMessage(msg.toPhone, msg.templateName, msg.language, params, msg.buttonPayloads ? JSON.parse(msg.buttonPayloads) : []);
    // A cart reminder to a customer who wrote in the last 24 hours goes as a normal message, which Meta doesn't
    // charge for. This is what Cost-saving waits for. If it isn't accepted, the approved template is sent.
    const free = msg.type.startsWith("cart_") && params.length && (await windowOpen(msg.shop, msg.toPhone));
    const wamid = free ? await sendText(conn, msg.toPhone, cartText(params)).catch(() => sendMessage(conn, body)) : await sendMessage(conn, body);
    await db.message.update({
      where: { id },
      data: { status: "sent", wamid, sentAt: new Date(), firstSentAt: msg.firstSentAt ?? new Date(), lastError: null, lastErrorCode: null },
    });
  } catch (e) {
    const err = e instanceof WhatsAppError ? e : new WhatsAppError(String((e as Error)?.message ?? e), 500);
    if (conn && isAccountError(err.code)) {
      // Account-level: keep the message waiting (attempt not counted) and hold the number.
      await recordAccountIssue(conn.phoneNumberId, err.code!, err.message);
      await db.message.update({
        where: { id },
        data: { status: "queued", attempts: { decrement: 1 }, lastError: err.message, lastErrorCode: err.code ?? null, availableAt: new Date(Date.now() + HOLD_MS) },
      });
      logJob("send_message", false, err.message);
      return;
    }
    // 132001: the template isn't on this WhatsApp account yet. Right after a store connects its own number its
    // messages are still being approved, so wait for that instead of losing the order's confirmation.
    if (err.code === 132001 && Date.now() - msg.createdAt.getTime() < 24 * 3_600_000) {
      await db.message.update({
        where: { id },
        data: { status: "queued", attempts: { decrement: 1 }, lastError: "Waiting for WhatsApp to approve this message", lastErrorCode: err.code, availableAt: new Date(Date.now() + 15 * 60_000) },
      });
      return;
    }
    const giveUp = !err.retryable || msg.attempts >= MAX_ATTEMPTS;
    await db.message.update({
      where: { id },
      data: {
        status: giveUp ? "failed" : "queued",
        lastError: err.message,
        lastErrorCode: err.code ?? null,
        availableAt: new Date(Date.now() + 2 ** msg.attempts * 30_000),
      },
    });
    console.error(`[whatsapp] send ${id} failed (attempt ${msg.attempts}): ${err.message}`);
    logJob("send_message", false, err.message);
  }
}

/** The reason logged when an order has a phone number that isn't a valid one for its country. */
export const INVALID_PHONE = "Invalid phone number";

/** Logs a message we could not even try to send (e.g. invalid phone), so it shows as Failed in the log. */

export async function logFailed(input: Omit<EnqueueInput, "dependsOnId"> & { toPhone: string; error: string }) {
  const t = await resolveTemplate(input.shop, input.template);
  const id = randomUUID();
  await db.message
    .create({
      data: {
        id,
        // Kept so that "Resend" later sends the same buttons, not an empty template.
        buttonPayloads: input.buttons ? JSON.stringify(input.buttons(id)) : null,
        shop: input.shop, orderId: input.orderId, orderName: input.orderName, type: input.type ?? input.template,
        priority: input.priority, toPhone: input.toPhone, customerName: input.customerName, templateName: t.name,
        language: t.language, params: JSON.stringify(input.params), status: "failed", lastError: input.error,
      },
    })
    .catch(() => {}); // duplicate webhook: already logged
}

/** Messages waiting to go out now. Automation rules timed for later ("2 days after fulfilment") are not waiting. */
export const waiting = (shop?: string) => ({
  status: "queued",
  ...(shop ? { shop } : {}),
  NOT: { type: { startsWith: "rule:" }, availableAt: { gt: new Date() } },
});

/**
 * "Clear queue now": everything queued (for one shop, or all) becomes due immediately and is sent
 * in priority order. Dependencies still hold: a shipping update waits for its own confirmation.
 */
export async function flushQueue(shop?: string) {
  const { count } = await db.message.updateMany({
    where: waiting(shop),
    data: { availableAt: new Date() },
  });
  await processQueue();
  const left = await db.message.count({ where: waiting(shop) });
  return { flushed: count, left };
}

/** Message statuses that can be sent again from the Message log. */
export const RESENDABLE = ["sent", "delivered", "read", "failed"];

/**
 * Message log "Resend": puts finished messages back in the queue (one row per order and type, so the
 * same row is reused, as COD reminders do). Skips messages still pending, cancelled ones, COD messages
 * the customer already answered, features switched off, and marketing to customers who opted out.
 */
export async function resendMessages(shop: string, ids: string[]): Promise<{ resent: number; skipped: number; reason: string | null }> {
  const unique = [...new Set(ids)].slice(0, 500);
  const blocked = await sendingBlocked(shop);
  if (blocked) return { resent: 0, skipped: unique.length, reason: blocked };
  const settings = await getSettings(shop);
  // Failed messages don't count as used, so cap resends to what the plan has left.
  const plan = await planStatus(shop);
  const room = plan.limit === null ? Infinity : Math.max(0, plan.limit - plan.used);
  const rows = await db.message.findMany({ where: { shop, id: { in: unique } } });
  let resent = 0;
  for (const m of rows) {
    if (resent >= room) break;
    if (!RESENDABLE.includes(m.status) || m.reply || featureBlocked(settings, m.priority)) continue;
    if ((m.priority >= PRIORITY.cart || isOffer(m)) && (await optedOut(shop, m.toPhone))) continue;
    const { count } = await db.message.updateMany({
      where: { id: m.id, status: m.status }, // skip if it changed meanwhile
      data: { status: "queued", wamid: null, attempts: 0, lastError: null, firstSentAt: null, availableAt: new Date() },
    });
    resent += count;
  }
  return { resent, skipped: unique.length - resent, reason: null };
}

let running = false;

/** Sends everything that is due, in priority order. Safe to call often. */
export async function processQueue() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const paused = (await db.shopSettings.findMany({ where: { suspended: true }, select: { shop: true } })).map((x) => x.shop);
      const due = await db.message.findMany({
        where: { status: "queued", availableAt: { lte: new Date() }, shop: { notIn: paused } },
        orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
        take: 500,
      });
      const depIds = due.map((m) => m.dependsOnId).filter(Boolean) as string[];
      const deps = depIds.length
        ? await db.message.findMany({ where: { id: { in: depIds } }, select: { id: true, status: true } })
        : [];
      const depDone = new Set(deps.filter((d) => DONE.includes(d.status)).map((d) => d.id));
      const ready = due.filter((m) => !m.dependsOnId || depDone.has(m.dependsOnId));
      if (!ready.length) break;
      // Reserve capacity: while orders are waiting, campaigns and cart reminders hold back.
      const reserve = (await getConfig("reserve_capacity", "off")) === "on";
      const batch = reserve && ready.some((m) => m.priority <= PRIORITY.shipping) ? ready.filter((m) => m.priority <= PRIORITY.shipping) : ready;
      // Small batches, then re-check: a new order confirmation never waits behind a long campaign.
      for (const m of batch.slice(0, 5)) await sendOne(m.id);
    }
  } finally {
    running = false;
  }
}

/** Unanswered COD verifications: send a reminder, or cancel + tag the order after the window. */
export async function runFollowUps(now = new Date()) {
  const open = await db.message.findMany({
    where: { type: "cod_order_verification", reply: null, status: { in: ["sent", "delivered", "read"] } },
  });
  // Shipped already: the customer is getting the order, so don't ask again and never cancel it.
  const shipped = new Set(
    open.length
      ? (await db.message.findMany({ where: { type: "order_shipped", orderId: { in: open.map((m) => m.orderId!) } }, select: { shop: true, orderId: true } })).map((m) => `${m.shop}|${m.orderId}`)
      : [],
  );
  const settingsCache = new Map<string, Awaited<ReturnType<typeof getSettings>>>();
  for (const m of open) {
    const s = settingsCache.get(m.shop) ?? (await getSettings(m.shop));
    settingsCache.set(m.shop, s);
    if (s.suspended || s.killConfirm || shipped.has(`${m.shop}|${m.orderId}`)) continue;
    const action = followUpAction(m, s, now);
    // Reminders are part of Automation rules (Basic plan and up); auto-cancel works on every plan.
    if (action === "remind" && !(await hasFeature(m.shop, "automations"))) continue;
    if (action === "remind") {
      // Same template and buttons again; the buttons still point at this row.
      // Only if still unanswered and not being sent: the customer may have replied since the query above.
      await db.message.updateMany({
        where: { id: m.id, reply: null, status: { in: ["sent", "delivered", "read"] } },
        data: { status: "queued", wamid: null, availableAt: now, remindersSent: { increment: 1 } },
      });
    } else if (action === "give_up") {
      const claimed = await db.message.updateMany({ where: { id: m.id, reply: null }, data: { reply: "no_reply", repliedAt: now } });
      if (claimed.count !== 1 || !m.orderId) continue;
      await runOrderAction(m, { tag: "No reply", cancelNote: `No WhatsApp reply within ${s.cancelAfterHours}h` });
    }
  }
  await retryOrderActions();
  if (open.length) await processQueue();
}

declare global {
  // eslint-disable-next-line no-var
  var whatsappWorkerStarted: boolean | undefined;
}

/** Starts a background tick (once per process) for retries and delayed sends. */
export function startWorker() {
  if (global.whatsappWorkerStarted) return;
  global.whatsappWorkerStarted = true;
  // Rows left in "processing" by a process that stopped mid-send go back to the queue. The app runs one
  // worker (single instance), so at start-up nothing else can be sending them.
  db.message
    .updateMany({
      where: { status: "processing" },
      data: { status: "queued" },
    })
    .catch(() => {});
  // The same for a campaign whose recipients were still being added: it continues where it stopped.
  db.campaign.updateMany({ where: { status: "sending" }, data: { status: "scheduled" } }).catch(() => {});
  setInterval(() => processQueue().catch((e) => console.error("[whatsapp] queue error", e)), 5_000);
  setInterval(() => tracked("cod_follow_ups", runFollowUps), 5 * 60_000);
  // Soon after a start too: with regular updates the app may never run a full day.
  setTimeout(() => tracked("retention", runRetention), 60_000);
  setInterval(() => tracked("retention", runRetention), 24 * 3_600_000);
  // Meta checks the address right away, so connect once the server is listening.
  setTimeout(() => import("./metaWebhook.server").then((m) => m.registerMetaWebhook()), 8_000);
  // Loaded lazily: jobs.server imports this module.
  import("../jobs/jobs.server").then(({ runCampaigns, runCartRecovery, runReviews, runDigests, runQualityPoll }) => {
    setInterval(() => tracked("review_requests", runReviews), 30 * 60_000);
    setInterval(() => tracked("quality_poll", runQualityPoll), 3_600_000);
    setInterval(() => tracked("ai_digest", runDigests), 60 * 60_000);
    setInterval(() => tracked("campaigns", runCampaigns), 60_000);
    setInterval(() => tracked("cart_recovery", runCartRecovery), 10 * 60_000);
  });
}
