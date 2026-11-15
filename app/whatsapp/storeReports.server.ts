// Sales, customer and product reports read live from Shopify for the Analytics tabs.
// To match Shopify's own reports: days use the store's time zone, test and cancelled orders follow
// the Settings → Analytics data filters, and amounts are the current totals (after refunds and edits).
import db from "../db.server";

type Admin = { graphql: (q: string, o?: { variables: Record<string, unknown> }) => Promise<Response> };
type Money = { shopMoney: { amount: string; currencyCode: string } };

type OrderRow = {
  id: string;
  createdAt: string;
  test: boolean;
  cancelledAt: string | null;
  paymentGatewayNames: string[];
  returnStatus: string;
  currentTotalPriceSet: Money;
  currentSubtotalPriceSet: Money;
  discountCodes: string[];
  customer: { id: string; displayName: string; numberOfOrders: string } | null;
  lineItems: { nodes: { title: string; quantity: number }[] };
};

const MAX_PAGES = 20; // 5,000 orders

/** "YYYY-MM-DD" for a moment, in the store's time zone. */
const dayIn = (tz: string, d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

async function fetchOrders(admin: Admin, fromDay: string) {
  const orders: OrderRow[] = [];
  let after: string | null = null;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query Report($q: String!, $after: String) {
        orders(first: 250, query: $q, after: $after, sortKey: CREATED_AT) {
          nodes {
            id createdAt test cancelledAt paymentGatewayNames returnStatus discountCodes
            currentTotalPriceSet { shopMoney { amount currencyCode } }
            currentSubtotalPriceSet { shopMoney { amount currencyCode } }
            customer { id displayName numberOfOrders }
            lineItems(first: 20) { nodes { title quantity } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { variables: { q: `created_at:>=${fromDay}`, after } },
    );
    const json = (await res.json()) as { data?: { orders?: { nodes: OrderRow[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } };
    const data = json.data?.orders;
    if (!data) break;
    orders.push(...data.nodes);
    if (!data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor;
    if (page === MAX_PAGES - 1) truncated = true;
  }
  return { orders, truncated };
}

const top = <T,>(m: Map<string, T>, by: (v: T) => number, n: number) => [...m.entries()].sort((a, b) => by(b[1]) - by(a[1])).slice(0, n);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export async function storeReports(admin: Admin, shop: string, days: number) {
  const s = await db.shopSettings.findUnique({ where: { shop } });
  const shopRes = await admin.graphql(`#graphql
    query Tz { shop { ianaTimezone currencyCode } }`);
  const shopInfo = ((await shopRes.json()) as { data?: { shop?: { ianaTimezone: string; currencyCode: string } } }).data?.shop;
  const tz = shopInfo?.ianaTimezone || "UTC";
  const weeksShown = Math.min(8, Math.ceil(days / 7));
  const now = new Date();
  const fromDay = dayIn(tz, new Date(now.getTime() - Math.max(days, weeksShown * 7) * 86_400_000));
  const periodStartDay = dayIn(tz, new Date(now.getTime() - (days - 1) * 86_400_000));

  const { orders: all, truncated } = await fetchOrders(admin, fromDay);
  const hiddenTest = all.filter((o) => o.test).length;
  const hiddenCancelled = all.filter((o) => o.cancelledAt && !o.test).length;
  const orders = all.filter((o) => !(s?.excludeTestOrders !== false && o.test) && !(s?.excludeCancelled !== false && o.cancelledAt));
  const amount = (o: OrderRow) => Number((s?.salesMeasure === "net" ? o.currentSubtotalPriceSet : o.currentTotalPriceSet).shopMoney.amount);
  const current = orders.filter((o) => dayIn(tz, new Date(o.createdAt)) >= periodStartDay);
  const total = current.reduce((a, o) => a + amount(o), 0);

  const weeks = Array.from({ length: weeksShown }, (_, i) => {
    const endDay = dayIn(tz, new Date(now.getTime() - i * 7 * 86_400_000));
    const startDay = dayIn(tz, new Date(now.getTime() - (i * 7 + 6) * 86_400_000));
    const inWeek = orders.filter((o) => {
      const d = dayIn(tz, new Date(o.createdAt));
      return d >= startDay && d <= endDay;
    });
    return { label: startDay, orders: inWeek.length, revenue: Math.round(inWeek.reduce((a, o) => a + amount(o), 0)) };
  }).reverse();

  const discounts = new Map<string, { orders: number; revenue: number }>();
  const products = new Map<string, number>();
  const customers = new Map<string, { name: string; spent: number; orders: number }>();
  let returning = 0;
  let fresh = 0;
  for (const o of current) {
    for (const code of o.discountCodes) {
      const d = discounts.get(code) ?? { orders: 0, revenue: 0 };
      d.orders++;
      d.revenue += amount(o);
      discounts.set(code, d);
    }
    for (const l of o.lineItems.nodes) products.set(l.title, (products.get(l.title) ?? 0) + l.quantity);
    if (o.customer) {
      if (Number(o.customer.numberOfOrders) > 1) returning++;
      else fresh++;
      const c = customers.get(o.customer.id) ?? { name: o.customer.displayName, spent: 0, orders: 0 };
      c.spent += amount(o);
      c.orders++;
      customers.set(o.customer.id, c);
    }
  }

  // Top-3 product comparison on five 0-100 scores (higher is always better).
  const best = top(products, (q) => q, 10).map(([title, quantity]) => ({ title, quantity }));
  const top3 = best.slice(0, 3);
  const ids = current.map((o) => o.id);
  const msgs = ids.length
    ? await db.message.findMany({ where: { shop, orderId: { in: ids }, type: { in: ["cod_order_verification", "order_delivered"] } }, select: { orderId: true, type: true, reply: true, createdAt: true } })
    : [];
  const maxUnits = top3[0]?.quantity ?? 1;
  const radar = top3.map((p) => {
    const withProduct = current.filter((o) => o.lineItems.nodes.some((l) => l.title === p.title));
    const cod = withProduct.filter((o) => o.paymentGatewayNames.some((g) => /cash on delivery|cod/i.test(g)));
    const codMsgs = msgs.filter((m) => m.type === "cod_order_verification" && cod.some((o) => o.id === m.orderId));
    const delivered = withProduct.map((o) => ({ o, d: msgs.find((m) => m.type === "order_delivered" && m.orderId === o.id) })).filter((x) => x.d);
    const onTime = delivered.filter((x) => x.d!.createdAt.getTime() - new Date(x.o.createdAt).getTime() <= 5 * 86_400_000);
    const returned = withProduct.filter((o) => o.returnStatus && o.returnStatus !== "NO_RETURN");
    return {
      title: p.title,
      scores: {
        sales: pct(p.quantity, maxUnits),
        response: pct(codMsgs.filter((m) => m.reply && m.reply !== "no_reply" && m.reply !== "store_cancelled").length, codMsgs.length),
        cod: pct(cod.length, withProduct.length),
        onTime: pct(onTime.length, delivered.length),
        returns: 100 - pct(returned.length, withProduct.length),
      },
    };
  });

  const lowRes = await admin.graphql(`#graphql
    query LowStock { productVariants(first: 20, query: "inventory_quantity:<5") { nodes { displayName inventoryQuantity } } }`);
  const low = ((await lowRes.json()) as { data?: { productVariants?: { nodes: { displayName: string; inventoryQuantity: number | null }[] } } }).data?.productVariants?.nodes ?? [];

  return {
    currency: shopInfo?.currencyCode ?? all[0]?.currentTotalPriceSet.shopMoney.currencyCode ?? "",
    timezone: tz,
    measure: s?.salesMeasure === "net" ? "Net sales (after discounts and refunds, before tax and shipping)" : "Total sales (after discounts and refunds, including tax and shipping)",
    hidden: { test: s?.excludeTestOrders !== false ? hiddenTest : 0, cancelled: s?.excludeCancelled !== false ? hiddenCancelled : 0 },
    truncated,
    sales: { total: Math.round(total), orders: current.length, aov: current.length ? Math.round(total / current.length) : 0, weeks, discounts: top(discounts, (d) => d.revenue, 10).map(([code, d]) => ({ code, orders: d.orders, revenue: Math.round(d.revenue) })) },
    customers: { fresh, returning, top: top(customers, (c) => c.spent, 10).map(([, c]) => ({ name: c.name, orders: c.orders, spent: Math.round(c.spent) })) },
    products: { best, low: low.map((v) => ({ title: v.displayName, quantity: v.inventoryQuantity ?? 0 })), radar },
  };
}
