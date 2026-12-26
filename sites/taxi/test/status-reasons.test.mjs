// What the visitor hears when a site action says no (B-071, CN-19; packages/core/src/flow/reasons.ts): every code the
// taxi can return has an assistant line (`reason.<CODE>`, never shown) and a visitor line (`status.reason.<CODE>`).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { loadSite } from "./load-site.js";

const { copy } = loadSite();
const backend = new URL("../backend/", import.meta.url);
/** The engine says this one itself (status.declined), so a site needs no line for it (reasons.ts SAID_BY_ENGINE). */
const SAID_BY_ENGINE = new Set(["DECLINED"]);

/** Every code the backend can raise: a TaxiError("CODE") or a refusal object with `code: "CODE"`. */
function codesInBackend() {
  const codes = new Set();
  for (const file of readdirSync(backend).filter((name) => name.endsWith(".js"))) {
    const text = readFileSync(new URL(file, backend), "utf8");
    for (const match of text.matchAll(/(?:TaxiError\(\s*|\bcode:\s*)"([A-Z][A-Z0-9_]+)"/g)) codes.add(match[1]);
  }
  return [...codes].filter((code) => !SAID_BY_ENGINE.has(code)).sort();
}

test("every code the taxi backend can raise has an assistant line and a visitor line", () => {
  const codes = codesInBackend();
  assert.ok(codes.length >= 9, `found only ${codes}`);
  for (const code of codes) {
    assert.ok(copy[`reason.${code}`], `reason.${code} is missing`);
    assert.ok(copy[`status.reason.${code}`], `status.reason.${code} is missing`);
  }
});

test("every assistant reason has a visitor line, and every visitor line has an assistant reason", () => {
  const assistant = Object.keys(copy).map((key) => /^reason\.([A-Z][A-Z0-9_]*)$/.exec(key)?.[1]).filter((code) => code && !SAID_BY_ENGINE.has(code));
  const visitor = Object.keys(copy).map((key) => /^status\.reason\.([A-Z][A-Z0-9_]*)$/.exec(key)?.[1]).filter(Boolean);
  assert.deepEqual([...assistant].sort(), [...visitor].sort());
});

test("a visitor line has no placeholder (no value is passed with it) and says what to do next", () => {
  for (const [key, entry] of Object.entries(copy)) {
    if (!key.startsWith("status.reason.")) continue;
    assert.doesNotMatch(entry.text, /⟦[A-Z]\d+⟧/, `${key} has a placeholder`);
    assert.equal(entry.params, undefined, `${key} has params`);
  }
});

test("the suggestion labels the concierge may show are in the table (conv.suggest.<step id>)", () => {
  const flow = JSON.parse(readFileSync(new URL("../shapeshift-flows.json", import.meta.url), "utf8"));
  const stepIds = new Set(JSON.stringify(flow).match(/"id":\s*"([a-z_]+)"/g)?.map((m) => m.replace(/.*"([a-z_]+)"$/, "$1")));
  for (const id of ["review", "choose_pickup"]) {
    assert.ok(copy[`conv.suggest.${id}`], `conv.suggest.${id} is missing`);
    assert.ok(stepIds.has(id), `${id} is not a step of the taxi flow`);
  }
});
