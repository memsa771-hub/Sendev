// Filter choices for Settings → WhatsApp → Logs, shared by the page (browser) and logs.server.ts.
export const MESSAGE_TYPES: [string, string][] = [
  ["", "Type"], ["confirmation", "Order confirmation"], ["cod", "COD verification"], ["shipping", "Shipped"],
  ["cart", "Cart reminder"], ["campaign", "Campaign"], ["review", "Review request"], ["rule", "Automation rule"],
];

export const MESSAGE_STATUSES: [string, string][] = [
  ["", "Status"], ["queued", "Queued"], ["processing", "Sending"], ["sent", "Sent"], ["delivered", "Delivered"],
  ["read", "Read"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["replied", "Customer replied"],
];
