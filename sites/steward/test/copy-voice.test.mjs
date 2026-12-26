// B15's voice lint (sites/hotel/test/copy-voice.test.mjs, content.md rule 3 and 11B) run over the Steward's English table:
// a sentence over 15 words has a `.plain` variant, a plain variant says it in sentences of at most 15 words, and it keeps every value
// the base has (a plain variant may drop a date, never anything else, and never adds a placeholder). The Hindi table must carry the same keys.
import assert from "node:assert/strict";
import test from "node:test";
import { readJson } from "./harness.mjs";

const PLAIN_SENTENCE_MAX_WORDS = 15;
const en = readJson("copy/en.json");
const hi = readJson("copy/hi.json");
const entries = Object.entries(en).filter(([key]) => key !== "meta");
const words = (sentence) => sentence.replace(/⟦[A-Z]\d+⟧/g, "X").split(/\s+/).filter(Boolean).length;
const longest = (text) => Math.max(...text.split(/(?<=[.!?])\s+/).filter(Boolean).map(words));
const tokens = (text) => new Set(text.match(/⟦[A-Z]\d+⟧/g) ?? []);

test("every string with a sentence over 15 words has a plain variant", () => {
  const found = entries
    .filter(([key, entry]) => !key.includes(".plain") && longest(entry.text) > PLAIN_SENTENCE_MAX_WORDS)
    .filter(([key]) => !(`${key}.plain` in en))
    .map(([key]) => key);
  assert.deepEqual(found, []);
});

test("every plain variant has its base key, short sentences, the base's values and the same params", () => {
  const found = [];
  for (const [key, entry] of entries.filter(([key]) => key.endsWith(".plain"))) {
    const base = key.slice(0, -".plain".length);
    if (!(base in en)) {
      found.push(`${key}: no base key ${base}`);
      continue;
    }
    if (longest(entry.text) > PLAIN_SENTENCE_MAX_WORDS) found.push(`${key}: a sentence over ${PLAIN_SENTENCE_MAX_WORDS} words`);
    const [plain, full] = [tokens(entry.text), tokens(en[base].text)];
    if ([...plain].some((token) => !full.has(token))) found.push(`${key}: a placeholder ${base} does not have`);
    if ([...full].some((token) => !plain.has(token) && !token.startsWith("⟦D"))) found.push(`${key}: drops a value that is not a date`);
    if (JSON.stringify(entry.params ?? null) !== JSON.stringify(en[base].params ?? null)) found.push(`${key}: params differ from ${base}`);
  }
  assert.deepEqual(found, []);
});

test("the Hindi table has the same keys and the same placeholders as the English one", () => {
  assert.deepEqual(Object.keys(hi).sort(), Object.keys(en).sort());
  const found = Object.entries(en)
    .filter(([key]) => key !== "meta")
    .filter(([key, entry]) => [...tokens(entry.text)].sort().join() !== [...tokens(hi[key].text)].sort().join())
    .map(([key]) => key);
  assert.deepEqual(found, []);
});
