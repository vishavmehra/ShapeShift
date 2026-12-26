// Who the copy names (tracker T-807, docs/glossary.md 11E, GL-27): the copy talks to "you"; where it must name the person it says
// "visitor"; "guests" only on the hotel's tables and "passengers" only on the taxi's. One word for one thing is also WCAG 3.2.4.
// The glossary asks for this search at each copy review; this test is that search, over every English and Hindi table of the three
// sites and the core copy. Values only: a key such as `prefs.source.user` is a name in code, not a word the visitor reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => JSON.parse(readFileSync(root + path, "utf8"));
/** Every string a table holds, with its key, skipping the table's own `meta`. */
const leaves = (table) => {
  const out = [];
  const walk = (value, key) => {
    if (typeof value === "string") out.push([key, value]);
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) if (k !== "meta") walk(v, key.length > 0 && !/^(text|one|other|few|many|zero)$/.test(k) ? `${key}.${k}` : key || k);
  };
  walk(table, "");
  return out.filter(([key]) => key.length > 0);
};
const TABLES = {
  hotel: ["sites/hotel/copy/en.json", "sites/hotel/copy/public.en.json"],
  taxi: ["sites/taxi/copy/en.json", "sites/taxi/copy/public.en.json"],
  steward: ["sites/steward/copy/en.json"],
  core: ["packages/core/src/copy/en.json"],
};
const HINDI = (path) => path.replace(/\.en\.json$/, ".hi.json").replace(/\/en\.json$/, "/hi.json");
const english = Object.entries(TABLES).flatMap(([site, paths]) => paths.flatMap((path) => leaves(read(path)).map(([key, text]) => ({ site, path, key, text }))));
const hindi = Object.entries(TABLES).flatMap(([site, paths]) => paths.flatMap((path) => leaves(read(HINDI(path))).map(([key, text]) => ({ site, path: HINDI(path), key, text }))));
const found = (rows, pattern, ok = () => true) => rows.filter((row) => pattern.test(row.text) && ok(row)).map((row) => `${row.path} ${row.key}: ${row.text.slice(0, 80)}`);

test("the tables were read (the search is not empty)", () => {
  assert.ok(english.length > 1500 && hindi.length > 1500, `${english.length} English and ${hindi.length} Hindi strings`);
  assert.ok(english.some((row) => /\bvisitor\b/i.test(row.text)), "the word visitor is used");
});

test("no English string calls the person a user, customer, client or the like (GL-27)", () => {
  assert.deepEqual(found(english, /\b(users?|customers?|clients?|end[- ]users?|shoppers?|patrons?|travell?ers?|riders?|account holders?)\b/i), []);
});

test("guests are the hotel's word and passengers the taxi's; the Steward and the core use neither as a name for the visitor", () => {
  assert.deepEqual(found(english, /\bpassengers?\b/i, (row) => row.site !== "taxi"), [], "passengers outside the taxi");
  assert.deepEqual(found(english, /\bguests?\b/i, (row) => row.site !== "hotel"), [], "guests outside the hotel");
});

test("no Hindi string uses a second word for the visitor, customer or guest (one word each: आगंतुक, मेहमान, यात्री)", () => {
  assert.deepEqual(found(hindi, /उपयोगकर्ता|यूज़र|यूजर|ग्राहक|क्लाइंट|अतिथि|गेस्ट|पैसेंजर|विजिटर/), []);
  // The one transliteration is "visitor code" (a scrambled code, not the person): it is allowed only where the English says so.
  const englishOf = new Map(english.map((row) => [`${row.path}|${row.key}`, row.text]));
  assert.deepEqual(
    found(hindi, /विज़िटर/, (row) => !/\bvisitor code\b/.test(englishOf.get(`${row.path.replace(/\.hi\.json$/, ".en.json").replace(/\/hi\.json$/, "/en.json")}|${row.key}`) ?? "")),
    [],
    "विज़िटर only for 'visitor code'",
  );
  assert.deepEqual(found(hindi, /मेहमान/, (row) => row.site !== "hotel"), [], "मेहमान (guests) outside the hotel");
  assert.deepEqual(found(hindi, /यात्री/, (row) => row.site !== "taxi" && row.site !== "core"), [], "यात्री (passengers) outside the taxi");
});

test("the check itself finds a banned word (negative control)", () => {
  assert.equal(found([{ path: "x", key: "k", text: "The customer taps Book." }], /\b(users?|customers?|clients?)\b/i).length, 1);
  assert.equal(found([{ path: "x", key: "k", text: "You tap Book." }], /\b(users?|customers?|clients?)\b/i).length, 0);
});
