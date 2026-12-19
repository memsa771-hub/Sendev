// Calls into the shop's Shopify Admin API on the merchant's behalf (background jobs and webhooks).
// Tags are Shopify's own way to mark orders, so merchants can filter them in Orders and use them in Shopify Flow.
import { unauthenticated } from "../../shopify.server";

type UserError = { message: string };

/** Runs an Admin GraphQL query for a shop; logs userErrors and returns `data`. */
export async function gql<T = Record<string, unknown>>(shop: string, query: string, variables: Record<string, unknown> = {}) {
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(query, { variables });
  const json = (await res.json()) as { data?: T; errors?: unknown };
  if (json.errors) console.error(`[shopify] ${shop}:`, JSON.stringify(json.errors));
  for (const payload of Object.values((json.data ?? {}) as Record<string, unknown>)) {
    const p = payload as { userErrors?: UserError[]; orderCancelUserErrors?: UserError[] } | null;
    const errors = [...(p?.userErrors ?? []), ...(p?.orderCancelUserErrors ?? [])];
    if (errors.length) console.error(`[shopify] ${shop}:`, errors.map((e) => e.message).join("; "));
  }
  return json.data as T | undefined;
}

export function tagOrder(shop: string, orderId: string, tags: string[]) {
  return gql<{ tagsAdd: { userErrors: UserError[] } | null }>(
    shop,
    `#graphql
    mutation TagOrder($id: ID!, $tags: [String!]!) {
      tagsAdd(id: $id, tags: $tags) { userErrors { message } }
    }`,
    { id: orderId, tags },
  );
}

/** Cancels and restocks an order. `ok` is false when Shopify refuses (already paid, fulfilled or cancelled). */
export async function cancelOrder(shop: string, orderId: string, staffNote: string) {
  const data = await gql<{ orderCancel?: { orderCancelUserErrors: UserError[] } | null }>(
    shop,
    `#graphql
    mutation CancelOrder($orderId: ID!, $staffNote: String) {
      orderCancel(orderId: $orderId, reason: CUSTOMER, restock: true, notifyCustomer: false, staffNote: $staffNote) {
        orderCancelUserErrors { message }
      }
    }`,
    { orderId, staffNote },
  );
  const errors = data?.orderCancel?.orderCancelUserErrors ?? [];
  return { ok: !!data?.orderCancel && errors.length === 0, errors: errors.map((e) => e.message) };
}

// ---- Orders (self-service) ----

export type OrderStatus = {
  name: string;
  cancelledAt: string | null;
  displayFulfillmentStatus: string;
  statusPageUrl: string;
  note: string | null;
};

export async function getOrder(shop: string, id: string) {
  const d = await gql<{ order: OrderStatus | null }>(
    shop,
    `#graphql
    query OrderStatus($id: ID!) {
      order(id: $id) {
        name cancelledAt displayFulfillmentStatus statusPageUrl note
      }
    }`,
    { id },
  );
  return d?.order ?? null;
}

const REQUESTS = {
  address: { label: "WhatsApp address change", tag: "Address change" },
  return: { label: "WhatsApp return note", tag: "Return note" },
};

/** Adds a customer's request (new address, or a note with a return) to the order note and tags the order, for staff. */
export async function addOrderRequest(shop: string, id: string, kind: keyof typeof REQUESTS, text: string) {
  const { label, tag } = REQUESTS[kind];
  const order = await getOrder(shop, id);
  // Saving a note replaces the old one, so never write it without having read the current one.
  if (!order) return;
  const note = [order.note, `${label} (${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC): ${text}`]
    .filter(Boolean)
    .join("\n\n");
  await gql(
    shop,
    `#graphql
    mutation OrderNote($input: OrderInput!) { orderUpdate(input: $input) { userErrors { message } } }`,
    { input: { id, note } },
  );
  await tagOrder(shop, id, [tag]);
}

// ---- Customers / consent ----

/**
 * The order's customer, their default phone and that phone's WhatsApp offers status in Shopify (null when the order
 * has no customer). The status belongs to that phone only, which may not be the number the order was messaged on.
 */
export async function orderCustomer(shop: string, orderId: string) {
  const d = await gql<{ order: { customer: { id: string; defaultPhoneNumber: { phoneNumber: string | null; whatsAppMarketingConsent: { state: string } | null } | null } | null } | null }>(
    shop,
    `#graphql
    query OrderCustomer($id: ID!) {
      order(id: $id) { customer { id defaultPhoneNumber { phoneNumber whatsAppMarketingConsent { state } } } }
    }`,
    { id: orderId },
  );
  const c = d?.order?.customer;
  return c ? { id: c.id, phone: c.defaultPhoneNumber?.phoneNumber ?? null, state: c.defaultPhoneNumber?.whatsAppMarketingConsent?.state ?? null } : null;
}

async function customerIdByPhone(shop: string, phone: string) {
  const d = await gql<{ customers: { nodes: { id: string }[] } }>(
    shop,
    `#graphql
    query CustomerByPhone($q: String!) { customers(first: 1, query: $q) { nodes { id } } }`,
    { q: `phone:+${phone}` },
  );
  return d?.customers.nodes[0]?.id ?? null;
}

/** Sets the WhatsApp offers status of the customer with this phone (or of `customerId`). False when there is no such customer. */
export async function setWhatsAppConsentFor(shop: string, phone: string, state: "SUBSCRIBED" | "UNSUBSCRIBED", customerId?: string | null) {
  const id = customerId || (await customerIdByPhone(shop, phone));
  if (!id) return false;
  await setWhatsAppConsent(shop, id, state);
  return true;
}

/** Puts this phone on a customer who has none, so Shopify can store their WhatsApp offers status. False if Shopify refused. */
export async function addCustomerPhone(shop: string, customerId: string, phone: string) {
  const d = await gql<{ customerUpdate: { userErrors: UserError[] } | null }>(
    shop,
    `#graphql
    mutation AddPhone($input: CustomerInput!) { customerUpdate(input: $input) { userErrors { message } } }`,
    { input: { id: customerId, phone: `+${phone}` } },
  );
  return Boolean(d?.customerUpdate && !d.customerUpdate.userErrors.length);
}

export function unsubscribeWhatsApp(shop: string, phone: string) {
  return setWhatsAppConsentFor(shop, phone, "UNSUBSCRIBED");
}

export function setWhatsAppConsent(shop: string, customerId: string, state: "SUBSCRIBED" | "UNSUBSCRIBED") {
  return gql(
    shop,
    `#graphql
    mutation Consent($input: CustomerWhatsAppMarketingConsentUpdateInput!) {
      customerWhatsAppMarketingConsentUpdate(input: $input) { userErrors { message } }
    }`,
    {
      input: {
        customerId,
        whatsAppMarketingConsent: { state, ...(state === "SUBSCRIBED" ? { optInLevel: "SINGLE_OPT_IN" } : {}) },
      },
    },
  );
}

// ---- Abandoned checkouts (cart recovery) ----

type Money = { shopMoney: { amount: string; currencyCode: string } };
type ConsentPhone = { phoneNumber: string; whatsAppMarketingConsent: { state: string } } | null;
type AddressPhone = { phone: string | null; countryCodeV2: string | null } | null;

export type AbandonedCheckout = {
  id: string;
  abandonedCheckoutUrl: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  totalPriceSet: Money;
  lineItems: { nodes: { title: string; quantity: number }[] };
  customer: { id: string; firstName: string | null; defaultPhoneNumber: ConsentPhone; defaultAddress: AddressPhone } | null;
};

type CheckoutPage = { abandonedCheckouts: { nodes: AbandonedCheckout[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

/** Abandoned checkouts updated since `since`, all pages (up to 1,000). */
export async function recentAbandonedCheckouts(shop: string, since: Date) {
  const out: AbandonedCheckout[] = [];
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const d: CheckoutPage | null | undefined = await gql<CheckoutPage>(
      shop,
      `#graphql
      query Abandoned($q: String!, $after: String) {
        abandonedCheckouts(first: 100, query: $q, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id abandonedCheckoutUrl createdAt updatedAt completedAt
            totalPriceSet { shopMoney { amount currencyCode } }
            lineItems(first: 3) { nodes { title quantity } }
            customer { id firstName defaultPhoneNumber { phoneNumber whatsAppMarketingConsent { state } } defaultAddress { phone countryCodeV2 } }
          }
        }
      }`,
      { q: `updated_at:>='${since.toISOString()}'`, after },
    );
    if (!d) break;
    out.push(...d.abandonedCheckouts.nodes);
    if (!d.abandonedCheckouts.pageInfo.hasNextPage) break;
    after = d.abandonedCheckouts.pageInfo.endCursor;
  }
  return out;
}

/** Single-use percentage code that only this customer can use. Returns false if Shopify refused it. */
export async function createCustomerDiscount(shop: string, customerId: string, code: string, percent: number, endsAt: Date) {
  const d = await gql<{ discountCodeBasicCreate: { codeDiscountNode: { id: string } | null } }>(
    shop,
    `#graphql
    mutation CartCode($d: DiscountCodeBasicInput!) {
      discountCodeBasicCreate(basicCodeDiscount: $d) { codeDiscountNode { id } userErrors { message } }
    }`,
    {
      d: {
        title: `WhatsApp cart recovery ${code}`,
        code,
        startsAt: new Date().toISOString(),
        endsAt: endsAt.toISOString(),
        context: { customers: { add: [customerId] } },
        customerGets: { value: { percentage: percent / 100 }, items: { all: true } },
        usageLimit: 1,
        appliesOncePerCustomer: true,
      },
    },
  );
  return Boolean(d?.discountCodeBasicCreate.codeDiscountNode);
}

// ---- Segments (campaigns) ----

export type SegmentMember = { id: string; firstName: string | null; defaultPhoneNumber: ConsentPhone; defaultAddress: AddressPhone };

export async function segmentMembersPage(shop: string, segmentId: string, after: string | null) {
  const d = await gql<{
    customerSegmentMembers: { totalCount: number; edges: { node: SegmentMember }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  }>(
    shop,
    `#graphql
    query Members($segmentId: ID!, $after: String) {
      customerSegmentMembers(segmentId: $segmentId, first: 250, after: $after) {
        totalCount
        edges { node { id firstName defaultPhoneNumber { phoneNumber whatsAppMarketingConsent { state } } defaultAddress { phone countryCodeV2 } } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { segmentId, after },
  );
  const c = d?.customerSegmentMembers;
  // Segment member lists only come as edges (no "nodes" shortcut on this connection).
  return c ? { totalCount: c.totalCount, nodes: c.edges.map((e) => e.node), pageInfo: c.pageInfo } : null;
}

// ---- COD payment ----

/** Shopify's hosted payment page for an unpaid order, if it has one. */
export async function paymentLink(shop: string, id: string) {
  const d = await gql<{ order: { paymentCollectionDetails: { additionalPaymentCollectionUrl: string | null } | null } | null }>(
    shop,
    `#graphql
    query PayLink($id: ID!) { order(id: $id) { paymentCollectionDetails { additionalPaymentCollectionUrl } } }`,
    { id },
  );
  return d?.order?.paymentCollectionDetails?.additionalPaymentCollectionUrl ?? null;
}

// ---- Address change ----

type ShipTo = { firstName: string | null; lastName: string | null; phone: string | null; company: string | null; zip: string | null; countryCodeV2: string | null; provinceCode: string | null };

/** Replaces street and city on the order, keeping the rest of the address. */
export async function updateShippingAddress(shop: string, id: string, street: string, city: string) {
  const d = await gql<{ order: { shippingAddress: ShipTo | null } | null }>(
    shop,
    `#graphql
    query ShipTo($id: ID!) { order(id: $id) { shippingAddress { firstName lastName phone company zip countryCodeV2 provinceCode } } }`,
    { id },
  );
  const a = d?.order?.shippingAddress;
  if (!a) return false;
  const r = await gql<{ orderUpdate: { order: { id: string } | null; userErrors: { message: string }[] } }>(
    shop,
    `#graphql
    mutation Ship($input: OrderInput!) { orderUpdate(input: $input) { order { id } userErrors { message } } }`,
    {
      input: {
        id,
        shippingAddress: {
          firstName: a.firstName, lastName: a.lastName, phone: a.phone, company: a.company, zip: a.zip,
          countryCode: a.countryCodeV2, provinceCode: a.provinceCode, address1: street, city,
        },
      },
    },
  );
  const ok = Boolean(r?.orderUpdate.order) && !r?.orderUpdate.userErrors.length;
  if (ok) await tagOrder(shop, id, ["Address updated"]);
  return ok;
}

// ---- Returns and reorder ----

export type ReturnableItem = { id: string; title: string; quantity: number };

export async function returnableItems(shop: string, orderId: string): Promise<ReturnableItem[]> {
  const d = await gql<{
    returnableFulfillments: {
      nodes: { returnableFulfillmentLineItems: { nodes: { quantity: number; fulfillmentLineItem: { id: string; lineItem: { title: string } } }[] } }[];
    };
  }>(
    shop,
    `#graphql
    query Returnable($orderId: ID!) {
      returnableFulfillments(orderId: $orderId, first: 5) {
        nodes { returnableFulfillmentLineItems(first: 10) { nodes { quantity fulfillmentLineItem { id lineItem { title } } } } }
      }
    }`,
    { orderId },
  );
  return (d?.returnableFulfillments.nodes ?? []).flatMap((f) =>
    f.returnableFulfillmentLineItems.nodes.map((n) => ({ id: n.fulfillmentLineItem.id, title: n.fulfillmentLineItem.lineItem.title, quantity: n.quantity })),
  );
}

/** Files a return request in Shopify's own returns queue, for the merchant to approve. */
export async function requestReturn(shop: string, orderId: string, fulfillmentLineItemId: string, returnReason: string) {
  const d = await gql<{ returnRequest: { return: { id: string } | null; userErrors: { message: string }[] } }>(
    shop,
    `#graphql
    mutation Ret($input: ReturnRequestInput!) { returnRequest(input: $input) { return { id } userErrors { message } } }`,
    { input: { orderId, returnLineItems: [{ fulfillmentLineItemId, quantity: 1, returnReason }] } },
  );
  return Boolean(d?.returnRequest.return);
}

/** Shopify cart link with the same items as a past order. */
export async function reorderLink(shop: string, orderId: string) {
  const d = await gql<{
    shop: { primaryDomain: { url: string } };
    order: { lineItems: { nodes: { quantity: number; variant: { id: string } | null }[] } } | null;
  }>(
    shop,
    `#graphql
    query Reorder($id: ID!) {
      shop { primaryDomain { url } }
      order(id: $id) { lineItems(first: 20) { nodes { quantity variant { id } } } }
    }`,
    { id: orderId },
  );
  const items = (d?.order?.lineItems.nodes ?? []).filter((n) => n.variant);
  if (!d || !items.length) return null;
  return `${d.shop.primaryDomain.url}/cart/${items.map((n) => `${n.variant!.id.split("/").pop()}:${n.quantity}`).join(",")}`;
}

/** A few live products to suggest after a happy review. */
export async function suggestedProducts(shop: string) {
  const d = await gql<{ products: { nodes: { title: string; onlineStoreUrl: string | null }[] } }>(
    shop,
    `#graphql
    query Suggest { products(first: 10, sortKey: UPDATED_AT, reverse: true, query: "status:active") { nodes { title onlineStoreUrl } } }`,
  );
  return (d?.products.nodes ?? []).filter((p) => p.onlineStoreUrl).slice(0, 3);
}
