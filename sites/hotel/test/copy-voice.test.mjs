// T-732, T-755 (CN-01, CN-09): the voice and tone rules of content.md section 1 and 2 that a machine can check, run over every
// copy table of the hotel and the taxi: no banned words, no blame, no apology, no exclamation, digits for counts, one word for
// a booking, labels of at most 5 words, and a plain variant for every long sentence (at most 15 words a sentence in plain mode).
// A rule that needs a reader (is it kind? does it say what to do?) stays in the review log (content.md 11A), not here.
// The limits are the doc's own numbers (content.md rule 2 and 3); they are proposed for config/thresholds.ts (see the report).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sites = fileURLToPath(new URL("../../", import.meta.url));
const SITES = ["hotel", "taxi"];
const LABEL_MAX_WORDS = 5; // content.md rule 2
const PLAIN_SENTENCE_MAX_WORDS = 15; // content.md rule 3 and 11B

/** Keys whose words a model relays or a person never reads as page text: the reason strings an action returns to the model. */
const MODEL_FACING = /^reason\./;

const tables = Object.fromEntries(SITES.map((site) => [site, JSON.parse(readFileSync(`${sites}${site}/copy/en.json`, "utf8"))]));
const entries = (site) => Object.entries(tables[site]).filter(([key]) => key !== "meta");
const words = (sentence) => sentence.replace(/⟦[A-Z]\d+⟧/g, "X").split(/\s+/).filter(Boolean).length;
const sentences = (text) => text.split(/(?<=[.!?])\s+/).filter(Boolean);
const longest = (text) => Math.max(...sentences(text).map(words));

const BANNED = [
  [/\b(simply|just|easy|easily)\b/i, "rule 8: patronising"],
  [/\b(dementia|autistic|autism|disabled|impaired)\b/i, "rule 7: no condition labels"],
  [/\b(sorry|unfortunately|apologi[sz]e)\b/i, "voice: respectful, never apologetic"],
  [/!/, "voice: calm, no exclamation marks"],
  [/\b(you (entered|typed|chose) (it )?wrong|your fault|invalid input)\b/i, "rule 6: never blame"],
  [/\b(two|three|four|five|six|seven|eight|nine|ten)\s+(nights?|guests?|rooms?|minutes?|passengers?|hours?)\b/i, "rule 4: numbers as digits"],
  [/\breservations?\b/i, "rule 11: always \"booking\""],
  [/\bclick here\b/i, "rule 10: a link says where it goes"],
];

for (const site of SITES) {
  test(`${site}: no string breaks a voice rule`, () => {
    const found = [];
    for (const [key, entry] of entries(site)) {
      for (const [pattern, rule] of BANNED) if (pattern.test(entry.text)) found.push(`${key} (${rule})`);
    }
    assert.deepEqual(found, []);
  });

  test(`${site}: a button label is at most ${LABEL_MAX_WORDS} words`, () => {
    const labels = entries(site).filter(([key]) => /^action\..*\.label(\.plain)?$/.test(key));
    assert.ok(labels.length > 0);
    const found = labels.filter(([, entry]) => words(entry.text) > LABEL_MAX_WORDS).map(([key]) => key);
    assert.deepEqual(found, []);
  });

  test(`${site}: every plain variant has its base key, and says it in sentences of at most ${PLAIN_SENTENCE_MAX_WORDS} words`, () => {
    const found = [];
    for (const [key, entry] of entries(site).filter(([key]) => key.endsWith(".plain") || key.includes(".plain."))) {
      const base = key.replace(".plain", "");
      if (!(base in tables[site])) found.push(`${key}: no base key ${base}`);
      if (longest(entry.text) > PLAIN_SENTENCE_MAX_WORDS) found.push(`${key}: a sentence over ${PLAIN_SENTENCE_MAX_WORDS} words`);
      // A plain variant adds no value the base lacks, and drops nothing but a date (never a price, count or reference).
      const tokens = (text) => new Set(text.match(/⟦[A-Z]\d+⟧/g) ?? []);
      if (base in tables[site]) {
        const [plain, full] = [tokens(entry.text), tokens(tables[site][base].text)];
        if ([...plain].some((token) => !full.has(token))) found.push(`${key}: a placeholder ${base} does not have`);
        if ([...full].some((token) => !plain.has(token) && !token.startsWith("⟦D"))) found.push(`${key}: drops a value that is not a date`);
      }
    }
    assert.deepEqual(found, []);
  });

  test(`${site}: every string with a sentence over ${PLAIN_SENTENCE_MAX_WORDS} words has a plain variant`, () => {
    const found = entries(site)
      .filter(([key, entry]) => !key.includes(".plain") && !MODEL_FACING.test(key) && longest(entry.text) > PLAIN_SENTENCE_MAX_WORDS)
      .filter(([key]) => !(`${key}.plain` in tables[site]))
      .map(([key]) => key);
    assert.deepEqual(found, []);
  });
}
