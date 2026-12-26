// The copy table and glossary follow the rules in docs/content.md 3 and decision D-92: money and
// commitment copy is flagged noModel, every placeholder is described, locked terms are in the glossary.
import assert from "node:assert/strict";
import test from "node:test";
import { contracts } from "../backend/contracts.js";
import { loadSite } from "./load-site.js";

const { copy, glossary, taxi } = loadSite();
const entries = Object.entries(copy).filter(([key]) => key !== "meta"); // "meta" describes the table (docs/content.md 3.1)
const tokensOf = (text) => text.match(/⟦[A-Z]\d+⟧/g) ?? [];

test("every entry has text, and each distinct placeholder is described by one param", () => {
  assert.ok(entries.length > 100);
  for (const [key, entry] of entries) {
    assert.equal(typeof entry.text, "string", key);
    const tokens = new Set(tokensOf(entry.text));
    assert.equal(entry.params?.length ?? 0, tokens.size, `${key}: params must list each placeholder once`);
  }
});

test("money and commitment copy is flagged noModel (D-92): the policy prefixes, labels of writes, and any key that carries a price", () => {
  const prefixes = ["confirm.", "consent.", "review.", "hold.", "assistant.dialog."]; // the first four are NO_MODEL_PREFIXES in packages/core/src/text/tables.ts; the dialog words are this site's own commitment copy
  const prices = new Set(["baseFare", "perKm", "distanceFare", "total", "fare", "cancellationFee"]);
  const effect = (entry) => contracts[entry.boundTo]?.effect;
  let flagged = 0;
  for (const [key, entry] of entries) {
    const owed = prefixes.some((p) => key.startsWith(p)) || ["write", "irreversible"].includes(effect(entry)) || (entry.params ?? []).some((p) => prices.has(p));
    if (owed) {
      assert.equal(entry.noModel, true, `${key} is money or commitment copy`);
      flagged += 1;
    }
  }
  assert.ok(flagged >= 12, `only ${flagged} keys are owed the flag`);
  for (const key of ["assistant.label.baseFare", "assistant.label.distanceFare", "assistant.label.total", "slip.base", "slip.total"]) {
    assert.equal(copy[key]?.noModel, true, key);
  }
  // A button of the shaped flow is bound to an action of this site or to one of the flow's own words (shapeshift-flows.json).
  const FLOW_WORDS = new Set(["continue", "choose"]);
  for (const [key, entry] of entries) if (entry.boundTo) assert.ok(contracts[entry.boundTo] || FLOW_WORDS.has(entry.boundTo), `${key} is bound to an unknown action`);
  for (const action of ["book_ride", "cancel_booking"]) assert.equal(copy[`action.${action}.label`].boundTo, action);
});

test("the locked terms are in the glossary with their Hindi, and the copy says them by placeholder, not by retyping", () => {
  assert.deepEqual(Object.keys(glossary.locked).sort(), ["T.freeCancel1h", "T.wavAdvance"]);
  for (const [id, term] of Object.entries(glossary.locked)) {
    assert.ok(term.en && term.hi, `${id} needs English and Hindi`);
  }
  assert.equal(glossary.locked["T.freeCancel1h"].en, "Free cancellation until 1 hour before pickup");
  assert.equal(glossary.locked["T.wavAdvance"].en, "Wheelchair-accessible vehicles need 2 hours' notice");
  for (const [key, entry] of entries) {
    for (const term of Object.values(glossary.locked)) assert.ok(!entry.text.includes(term.en), `${key} retypes a locked term`);
  }
  // The terms say what the data says.
  assert.equal(taxi.cancelNoticeHours, 1);
  assert.equal(taxi.stepFreeNoticeHours, 2);
  for (const id of taxi.places) assert.ok(glossary.names[id]?.en, `${id} has no name`);
});

test("the copy never says the service is real, and no key promises more than the demo does", () => {
  assert.match(copy["footer.fiction"].text, /fictional/);
  for (const [key, entry] of entries) assert.doesNotMatch(entry.text, /\b(guarantee[sd]?|compliant|certified|official)\b/i, key);
});
