// Places test cash-on-delivery orders in the dev store, so the WhatsApp confirmation flow can be shown live.
//   node scripts/demo-orders.mjs +923001234567 [count] [shop]
// Uses the app's own Shopify access. Orders are marked as test orders and tagged "MFS demo".
import { PrismaClient } from "@prisma/client";

const phone = process.argv[2];
const count = Number(process.argv[3] || 1);
const shopArg = process.argv[4] || process.env.PREVIEW_SHOP;
if (!/^\+\d{8,15}$/.test(phone || "")) {
  console.error("Give the phone with country code, e.g. +923001234567");
  process.exit(1);
}

const db = new PrismaClient();
const shop = shopArg || (await db.session.findFirst({ where: { isOnline: false }, select: { shop: true } }))?.shop;
if (!shop) {
  console.error("No installed store found. Pass the shop domain as the third argument.");
  process.exit(1);
}
const session = await db.session.findFirst({ where: { shop, isOnline: false } });
await db.$disconnect();
if (!session) {
  console.error(`The app isn't installed on ${shop}.`);
  process.exit(1);
}
if (session.expires && session.expires.getTime() < Date.now()) {
  console.error("The app's Shopify access has expired. Open the app in Shopify admin once, then run this again.");
  process.exit(1);
}

const gql = async (query, variables) => {
  const res = await fetch(`https://${shop}/admin/api/2026-07/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
};

const { shop: info } = await gql("{ shop { currencyCode } }");
const products = [["Classic Cotton Shirt", 2500], ["Denim Jacket", 5400], ["Leather Wallet", 1800]];

for (let i = 0; i < count; i++) {
  const [title, price] = products[i % products.length];
  const money = { shopMoney: { amount: String(price), currencyCode: info.currencyCode } };
  const data = await gql(
    `mutation Demo($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
      orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
    }`,
    {
      order: {
        test: true,
        phone,
        tags: ["MFS demo"],
        financialStatus: "PENDING",
        currency: info.currencyCode,
        lineItems: [{ title, quantity: 1, priceSet: money }],
        shippingAddress: { firstName: "Demo", lastName: "Customer", address1: "House 14, Street 7", city: "Lahore", countryCode: "PK", phone },
        transactions: [{ gateway: "Cash on Delivery (COD)", kind: "SALE", status: "PENDING", amountSet: money }],
      },
      options: { sendReceipt: false },
    },
  );
  const r = data.orderCreate;
  if (r.userErrors.length) console.error("Shopify said:", r.userErrors.map((e) => e.message).join("; "));
  else console.log(`Created ${r.order.name} (${title}). The WhatsApp confirmation should arrive in a few seconds.`);
}
