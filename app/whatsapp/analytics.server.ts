// Shop-scoped numbers for the Analytics page and AI Command. Aggregates only: never names or phone numbers.
import db from "../db.server";

const since = (days: number, offsetDays = 0) => new Date(Date.now() - (days + offsetDays) * 86_400_000);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const REACHED = ["sent", "delivered", "read"];
type Range = { gte: Date; lt?: Date };
const range = (days: number, offsetDays = 0): Range => ({ gte: since(days, offsetDays), ...(offsetDays ? { lt: since(0, offsetDays) } : {}) });

const category = (type: string) =>
  type.startsWith("campaign:") || type.startsWith("cart_") ? "marketing" : type === "cod_order_verification" ? "utility or authentication" : "utility";

export async function whatsappFunnel(shop: string, days: number, offsetDays = 0) {
  const rows = await db.message.groupBy({ by: ["type", "status"], where: { shop, createdAt: range(days, offsetDays) }, _count: true });
  const n = (st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + r._count, 0);
  const sent = n(REACHED);
  const byCategory: Record<string, number> = {};
  for (const r of rows.filter((x) => REACHED.includes(x.status))) byCategory[category(r.type)] = (byCategory[category(r.type)] ?? 0) + r._count;
  return { sent, delivered: n(["delivered", "read"]), read: n(["read"]), failed: n(["failed"]), deliveryRate: pct(n(["delivered", "read"]), sent), readRate: pct(n(["read"]), sent), byCategory };
}

export async function codOutcomes(shop: string, days: number, offsetDays = 0) {
  const rows = await db.message.findMany({
    where: { shop, type: "cod_order_verification", createdAt: range(days, offsetDays) },
    select: { reply: true, createdAt: true, repliedAt: true, templateName: true },
  });
  const count = (r: string | null) => rows.filter((m) => m.reply === r).length;
  const answered = rows.filter((m) => m.repliedAt && ["confirm", "cancel", "change"].includes(m.reply ?? ""));
  const avg = answered.length ? answered.reduce((a, m) => a + (m.repliedAt!.getTime() - m.createdAt.getTime()), 0) / answered.length / 60_000 : 0;
  return {
    total: rows.length,
    confirmed: count("confirm"),
    cancelled: count("cancel"),
    changeRequested: count("change"),
    noReplyRtoRisk: count("no_reply"),
    waiting: count(null),
    otpVerificationsSent: rows.filter((m) => m.templateName === "cod_otp").length,
    confirmRate: pct(count("confirm"), rows.length),
    rtoRiskRate: pct(count("no_reply") + count("cancel"), rows.length),
    avgResponseMinutes: Math.round(avg),
  };
}

export async function cartRecovery(shop: string, days: number, offsetDays = 0) {
  const rows = await db.checkout.findMany({ where: { shop, abandonedAt: range(days, offsetDays) }, select: { status: true, total: true, currency: true, messagesSent: true } });
  const messaged = rows.filter((c) => c.messagesSent > 0);
  const recovered = rows.filter((c) => c.status === "recovered");
  return {
    abandoned: rows.length,
    messaged: messaged.length,
    recovered: recovered.length,
    recoveryRate: pct(recovered.length, messaged.length),
    revenueRecovered: Math.round(recovered.reduce((a, c) => a + c.total, 0) * 100) / 100,
    currency: rows[0]?.currency ?? "",
  };
}

export async function optIns(shop: string, days: number) {
  const [rows, orders] = await Promise.all([
    db.consentLog.groupBy({ by: ["event"], where: { shop, createdAt: range(days) }, _count: true }),
    db.message.count({ where: { shop, type: { in: ["order_confirmation", "cod_order_verification"] }, createdAt: range(days) } }),
  ]);
  const n = (e: string) => rows.find((r) => r.event === e)?._count ?? 0;
  return { optIns: n("opt_in"), optOuts: n("opt_out"), orders, optInRate: pct(n("opt_in"), orders) };
}

export async function campaignPerformance(shop: string, days: number, name?: string) {
  const list = await db.campaign.findMany({
    where: { shop, createdAt: range(days), ...(name ? { name: { contains: name } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const rows = await db.message.groupBy({ by: ["campaignId", "status"], where: { shop, campaignId: { in: list.map((c) => c.id) } }, _count: true });
  return list.map((c) => {
    const n = (st: string[]) => rows.filter((r) => r.campaignId === c.id && st.includes(r.status)).reduce((a, r) => a + r._count, 0);
    return { name: c.name, status: c.status, segment: c.segmentName, sent: n(REACHED), delivered: n(["delivered", "read"]), read: n(["read"]), failed: n(["failed"]) };
  });
}

export async function courierPerformance(shop: string, days: number) {
  const shipped = await db.message.findMany({ where: { shop, type: "order_shipped", createdAt: range(days) }, select: { orderId: true, params: true, createdAt: true, city: true } });
  const delivered = await db.message.findMany({ where: { shop, type: "order_delivered", orderId: { in: shipped.map((s) => s.orderId!).filter(Boolean) } }, select: { orderId: true, createdAt: true } });
  const by = new Map<string, { shipments: number; delivered: number; days: number }>();
  const cities = new Map<string, number>();
  for (const s of shipped) {
    const courier = (JSON.parse(s.params) as string[])[3] || "Unknown";
    const row = by.get(courier) ?? { shipments: 0, delivered: 0, days: 0 };
    row.shipments++;
    const d = delivered.find((x) => x.orderId === s.orderId);
    if (d) {
      row.delivered++;
      row.days += (d.createdAt.getTime() - s.createdAt.getTime()) / 86_400_000;
    }
    by.set(courier, row);
    if (s.city) cities.set(s.city, (cities.get(s.city) ?? 0) + 1);
  }
  return {
    couriers: [...by.entries()].map(([courier, r]) => ({ courier, shipments: r.shipments, deliveredRate: pct(r.delivered, r.shipments), avgTransitDays: r.delivered ? Math.round((r.days / r.delivered) * 10) / 10 : null })),
    topCities: [...cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([city, orders]) => ({ city, orders })),
  };
}
