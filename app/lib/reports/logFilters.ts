// Filter choices for the Dashboard message log, shared by the page (browser) and logs.server.ts.
export const MESSAGE_TYPES: [string, string][] = [
  ["", "Type"], ["confirmation", "Order confirmation"], ["cod", "COD verification"], ["shipping", "Shipped"],
  ["cart", "Cart reminder"], ["campaign", "Campaign"], ["review", "Review request"], ["rule", "Automation rule"],
];

/**
 * Status filters. Sent / Delivered / Read are the message's last state when the customer hasn't answered;
 * Confirmed / Order cancelled / Talk to agent are the customer's answer; "Not sent" = the app didn't send it
 * (e.g. the customer hasn't signed up for offers, or the order was cancelled first).
 */
export const MESSAGE_STATUSES: [string, string][] = [
  ["", "Status"], ["queued", "Queued"], ["processing", "Sending"], ["sent", "Sent"], ["delivered", "Delivered"],
  ["read", "Read"], ["replied", "Customer replied"], ["confirmed", "Confirmed"], ["order_cancelled", "Order cancelled"],
  ["agent", "Talk to agent"], ["failed", "Failed"], ["cancelled", "Not sent"],
];

/** Customer answers behind the answer filters. */
export const REPLY_FILTERS: Record<string, string[]> = {
  confirmed: ["confirm"],
  order_cancelled: ["cancel", "no_reply", "store_cancelled"],
  agent: ["change"],
};
