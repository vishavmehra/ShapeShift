// T-733 (CN-29, AC-17): every site's real glossary.json and copy table pass the engine's own schemas, with the validators the
// browser loads (generated from packages/core/schemas). Locked terms render only from the glossary (invariant I4), so a glossary the
// engine would refuse is a site the shaped path cannot start; this fails here instead of in a visitor's browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { copyTable, glossary } from "../../../packages/core/src/compile/generated/validators.generated.js";

const sites = fileURLToPath(new URL("../../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(sites + path, "utf8"));

for (const site of ["hotel", "taxi", "steward"]) {
  test(`${site}: glossary.json passes glossary.schema.json`, () => {
    assert.equal(glossary(json(`${site}/glossary.json`)), true, JSON.stringify(glossary.errors));
  });
  test(`${site}: copy/en.json passes copy-table.schema.json`, () => {
    assert.equal(copyTable(json(`${site}/copy/en.json`)), true, JSON.stringify(copyTable.errors));
  });
}

test("the locked terms every site shows are in its glossary in both languages", () => {
  const hotel = json("hotel/glossary.json").locked;
  for (const key of ["T.nonRefundable", "T.freeCancel48", "T.freeCancel7d", "T.taxesIncluded", "T.breakfastIncluded"]) {
    assert.ok(hotel[key]?.en && hotel[key]?.hi, `hotel ${key}`);
  }
  const taxi = json("taxi/glossary.json").locked;
  for (const key of ["T.freeCancel1h", "T.wavAdvance"]) assert.ok(taxi[key]?.en && taxi[key]?.hi, `taxi ${key}`);
});
