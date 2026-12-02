import { test } from "node:test";
import assert from "node:assert/strict";
import { customLabels, fillParams, templateName, usableIn, validateLibrary, type LibraryInput } from "./library.ts";

const ok: LibraryInput = {
  title: "Weekend sale", category: "MARKETING", language: "en",
  body: "Hi {{1}}, {{2}} has {{3}} off this weekend.",
  vars: [{ source: "first_name" }, { source: "store_name" }, { source: "custom", label: "Discount" }],
  example: ["Ayesha", "MFS Store", "20%"], buttons: ["Shop now"], footer: null,
};

test("validateLibrary: a correct template passes", () => {
  assert.deepEqual(validateLibrary(ok), []);
});

test("validateLibrary: catches Meta's rules", () => {
  const errs = (p: Partial<LibraryInput>) => validateLibrary({ ...ok, ...p }).join(" | ");
  assert.match(errs({ body: "{{1}} hello {{2}} and {{3}}" }), /start or end/);
  assert.match(errs({ body: "Hi {{1}}, {{3}} and {{4}} ok", vars: ok.vars }), /without gaps/);
  assert.match(errs({ body: "Hi {{1}}{{2}} x {{3}} ok" }), /between two variables/);
  assert.match(errs({ vars: ok.vars.slice(0, 2) }), /what fills each/);
  assert.match(errs({ vars: [ok.vars[0], ok.vars[1], { source: "custom" }] }), /name the text/);
  assert.match(errs({ example: ["a", "", "c"] }), /sample value/);
  assert.match(errs({ buttons: ["a", "b", "c", "d"] }), /At most 3/);
  assert.match(errs({ buttons: ["x".repeat(26)] }), /25 characters/);
  assert.match(errs({ buttons: ["✓ Yes"] }), /emojis/);
  assert.match(errs({ buttons: ["💬 Chat"] }), /emojis/);
  assert.deepEqual(validateLibrary({ ...ok, buttons: ["Shop now", "Talk to agent"] }), []);
  assert.match(errs({ language: "xx" }), /language/);
});

test("templateName and usableIn", () => {
  assert.equal(templateName("Weekend Sale 20%!"), "weekend_sale_20");
  assert.equal(usableIn([{ source: "order_number" }], "campaign"), false);
  assert.equal(usableIn([{ source: "order_number" }], "automation"), true);
});

test("fillParams fills each variable from its source", () => {
  const p = fillParams(ok.vars, { firstName: "Ali Khan", storeName: "MFS", storeLink: "https://x" }, ["15%"]);
  assert.deepEqual(p, ["Ali", "MFS", "15%"]);
  assert.deepEqual(fillParams([{ source: "first_name" }, { source: "order_number" }], { storeName: "S", storeLink: "l" }, []), ["there", "your order"]);
  assert.deepEqual(customLabels(ok.vars), ["Discount"]);
});
