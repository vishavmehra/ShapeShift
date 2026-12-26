// technical-doc 3.4, flow F-04: a key the active locale lacks reads in English and is reported once; the report names the key,
// never its text. A key that no table has is still an error (the page must not show a blank).
import assert from "node:assert/strict";
import test from "node:test";
import { makeCopy } from "../js/copy.js";

const en = { "a.title": { text: "Hello ⟦P1⟧", params: ["name"] }, "a.count": { text: "⟦N1⟧ items" }, "a.count.one": { text: "⟦N1⟧ item" }, "b.only": { text: "English only" } };
const hi = { "a.title": { text: "नमस्ते ⟦P1⟧" } };
const run = (options) => {
  const warned = [];
  return { warned, copy: makeCopy(hi, { fallback: en, warn: (key) => warned.push(key), ...options }) };
};

test("a key the locale has is used, and nothing is reported", () => {
  const { copy, warned } = run();
  assert.equal(copy.t("a.title", { P1: "Asha" }), "नमस्ते Asha");
  assert.deepEqual(warned, []);
});

test("a missing key reads in English, fills its placeholders, and is reported once by name", () => {
  const { copy, warned } = run();
  assert.equal(copy.t("b.only"), "English only");
  assert.equal(copy.t("b.only"), "English only");
  assert.equal(copy.tn("a.count", 1, { N1: 1 }), "1 item", "the .one variant is found in the fallback too");
  assert.deepEqual(warned, ["b.only", "a.count.one"]);
  assert.ok(warned.every((entry) => !entry.includes(" ")), "the report is a key, not text");
  assert.equal(copy.has("b.only"), true);
});

test("a key that neither table has still throws, and so does a missing key with no fallback", () => {
  assert.throws(() => run().copy.t("nope"), /Missing copy key: nope/);
  assert.throws(() => makeCopy(hi).t("b.only"), /Missing copy key: b\.only/);
  assert.equal(makeCopy(hi).has("b.only"), false);
});
