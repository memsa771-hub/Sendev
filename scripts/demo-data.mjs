// Sample data so the dev store's screens aren't empty in a demo.
//   npm run demo:seed     adds it
//   npm run demo:clear    removes all of it
// Only finished records are added, so the background jobs never try to send anything.
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const shop = process.argv[3] || "mfs-dev-aqwbkerj.myshopify.com";
const ORDER = "gid://shopify/Order/9000";
const PHONE = "9230000";
const day = 86_400_000;
const ago = (d) => new Date(Date.now() - d * day);

async function clear() {
  await db.message.deleteMany({ where: { shop, OR: [{ toPhone: { startsWith: PHONE } }, { orderId: { startsWith: ORDER } }] } });
  await db.checkout.deleteMany({ where: { shop, id: { startsWith: "demo-" } } });
  await db.campaign.deleteMany({ where: { shop, id: { startsWith: "demo-" } } });
  await db.chatMessage.deleteMany({ where: { shop, phone: { startsWith: PHONE } } });
  await db.chat.deleteMany({ where: { shop, phone: { startsWith: PHONE } } });
  await db.consentLog.deleteMany({ where: { shop, phone: { startsWith: PHONE } } });
}

async function seed() {
  await clear();
  const names = ["Amina", "Usman", "Hira", "Bilal", "Sana", "Umar", "Ayesha", "Hamza", "Zainab", "Ali", "Maryam", "Saad"];
  const cities = ["Lahore", "Karachi", "Islamabad", "Multan", "Faisalabad"];
  const couriers = ["TCS", "Leopards", "M&P"];
  const replies = ["confirm", "confirm", "confirm", "cancel", "change", "no_reply", "confirm", "confirm"];
  const statuses = ["read", "read", "delivered", "read", "delivered", "read", "read", "delivered"];
  const base = { shop, language: "en" };

  for (let i = 0; i < 40; i++) {
    const name = names[i % names.length];
    const toPhone = `${PHONE}${String(1000 + i)}`;
    const orderId = `${ORDER}${String(100 + i)}`;
    const orderName = `#${10400 + i}`;
    const city = cities[i % cities.length];
    const cod = i % 3 !== 0;
    const createdAt = ago(i * 0.7 + 0.2);
    const reply = cod ? replies[i % replies.length] : null;
    const status = statuses[i % statuses.length];
    const confirmation = await db.message.create({
      data: {
        ...base, orderId, orderName, toPhone, customerName: name, city, createdAt, sentAt: createdAt, status, priority: 0,
        type: cod ? "cod_order_verification" : "order_confirmation",
        templateName: cod ? "cod_order_verification" : "order_confirmation",
        params: JSON.stringify([name, orderName, "MFS Store", "PKR 4,500.00"]),
        reply, repliedAt: reply ? new Date(createdAt.getTime() + (20 + i * 3) * 60_000) : null,
      },
    });
    if (reply && reply !== "confirm") continue;
    const shipped = new Date(createdAt.getTime() + day);
    await db.message.create({
      data: {
        ...base, orderId, orderName, toPhone, customerName: name, city, createdAt: shipped, sentAt: shipped, status: "read", priority: 1, type: "order_shipped", templateName: "order_shipped", dependsOnId: confirmation.id,
        params: JSON.stringify([name, orderName, "MFS Store", couriers[i % couriers.length], "https://example.com/track"]),
      },
    });
    if (i % 2 === 0) {
      const delivered = new Date(shipped.getTime() + (1.5 + (i % 3)) * day);
      await db.message.create({
        data: { ...base, orderId, orderName, toPhone, customerName: name, createdAt: delivered, sentAt: delivered, status: "delivered", priority: 1, type: "order_delivered", templateName: "order_delivered", params: JSON.stringify([name, orderName, "MFS Store"]) },
      });
    }
  }

  await db.message.create({
    data: { ...base, orderId: `${ORDER}999`, orderName: "#10399", toPhone: "12345", customerName: "Test", priority: 0, type: "order_confirmation", templateName: "order_confirmation", params: "[]", status: "failed", lastError: "Invalid phone number" },
  }).catch(() => {});

  const cartStatus = ["recovered", "recovered", "lost", "completed", "recovered", "lost", "recovered", "lost"];
  for (let i = 0; i < 16; i++) {
    const status = cartStatus[i % cartStatus.length];
    await db.checkout.create({
      data: {
        id: `demo-${shop}-${i}`, shop, customerName: names[i % names.length], phone: `${PHONE}${2000 + i}`, total: 2500 + i * 310, currency: "PKR", url: "https://example.com", items: "2 x Blue Shirt",
        abandonedAt: ago(i * 1.5 + 0.5), stepsDone: 3, messagesSent: status === "completed" ? 0 : 2, lastCode: i % 2 ? "WA7K2M9Q" : null, status,
      },
    });
  }

  for (const [n, c] of [["Weekend sale", 0], ["New collection preview", 1]].entries()) {
    const [name, idx] = c;
    const id = `demo-${shop}-${n}`;
    await db.campaign.create({ data: { id, shop, name, segmentId: "gid://shopify/Segment/1", segmentName: idx ? "VIP customers" : "Purchased in last 90 days", templateName: "weekend_sale", language: "en", sendAt: ago(5 + n * 6), status: "sent", recipients: 12, revenue: idx ? 18400 : 26750, createdAt: ago(5 + n * 6) } });
    for (let i = 0; i < 12; i++) {
      await db.message.create({
        data: { ...base, orderId: `gid://shopify/Customer/9000${n}${i}`, toPhone: `${PHONE}${3000 + n * 100 + i}`, customerName: names[i], priority: 3, type: `campaign:${id}`, templateName: "weekend_sale", params: "[]", status: i % 4 === 3 ? "delivered" : "read", campaignId: id, createdAt: ago(5 + n * 6), sentAt: ago(5 + n * 6) },
      });
    }
  }

  const chats = [
    ["Usman", "#10401", [["in", "Please send size M instead of L"], ["out", "Sure, we have updated your order to size M."], ["in", "Thank you! When will it ship?"]]],
    ["Hira", "#10402", [["in", "Where is my order?"], ["out", "Order #10402 has shipped with TCS."]]],
  ];
  for (const [i, [name, , lines]] of chats.entries()) {
    const phone = `${PHONE}${1000 + i + 1}`;
    for (const [j, [direction, text]] of lines.entries()) {
      await db.chatMessage.create({ data: { shop, phone, direction, text, author: direction === "out" ? "Team" : null, status: direction === "out" ? "read" : null, createdAt: new Date(Date.now() - (lines.length - j) * 25 * 60_000) } });
    }
    console.log(`chat with ${name}`);
  }

  for (let i = 0; i < 20; i++) {
    await db.consentLog.create({ data: { shop, phone: `${PHONE}${1000 + i}`, event: "opt_in", source: "checkout", channel: "whatsapp", copyShown: "Yes, send my order updates and promotional offers from MFS Store on WhatsApp", sourceUrl: `https://${shop}/checkout`, createdAt: ago(i) } });
  }
}

try {
  if (process.argv[2] === "clear") await clear();
  else await seed();
  console.log(process.argv[2] === "clear" ? "Sample data removed." : "Sample data added.");
} finally {
  await db.$disconnect();
}
