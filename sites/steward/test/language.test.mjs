// T-075 / SB-04: an answer in another language than the page is shown as the peer wrote it, with a note (js/language.js).
import assert from "node:assert/strict";
import test from "node:test";
import { differs, languageOf, markForeign } from "../js/language.js";
import { readJson } from "./harness.mjs";

const FR = "Chambre: La chambre est disponible pour vous et votre famille avec le petit déjeuner dans la maison.";
const EN = "The room is free for you and your family, with a view of the sea.";
const DE = "Das Zimmer ist nicht frei für uns und wir wollen ein anderes Zimmer von Ihnen.";
const ES = "Los cuartos están libres para usted, pero este cuarto no tiene vista al mar.";
const HI = "कमरा खाली है और आपके परिवार के लिए तैयार है।";

test("each language is named from its own script or common words", () => {
  assert.deepEqual([FR, EN, DE, ES, HI].map(languageOf), ["fr", "en", "de", "es", "hi"]);
  assert.equal(languageOf("房间有空房"), "other");
  assert.equal(languageOf("Garden room Rs 4,200"), "latin"); // Latin, but not placed
  assert.equal(languageOf("12 / 34"), "");
});

test("an English page notes French, German, Spanish, Hindi and another script, never English or text it cannot place", () => {
  for (const text of [FR, DE, ES, HI, "房间有空房"]) assert.equal(differs(text, "en-IN"), true, text);
  for (const text of [EN, "Garden room Rs 4,200", "Room 4", "", "12 / 34"]) assert.equal(differs(text, "en-IN"), false, text);
});

test("a Hindi page notes the same English answer, and not its own language", () => {
  assert.equal(differs(HI, "hi-IN"), false);
  assert.equal(differs(EN, "hi-IN"), true);
  assert.equal(differs("Garden room Rs 4,200", "hi-IN"), true);
});

test("markForeign gives a block that it can name its lang, leaves others alone, and says whether any differ", () => {
  const block = (text) => ({ textContent: text, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const blocks = [block(EN), block(FR), block("房间有空房")];
  const root = { querySelectorAll: (selector) => (selector === "ss-text-block" ? blocks : []) };
  assert.equal(markForeign(root, "en-IN"), true);
  assert.deepEqual(blocks.map((b) => b.attrs), [{}, { lang: "fr" }, {}]); // a script it cannot name is noted, not labelled
  assert.equal(markForeign({ querySelectorAll: () => [block(EN)] }, "en-IN"), false);
});

test("the note is worded in both languages, with no placeholders", () => {
  for (const file of ["copy/en.json", "copy/hi.json"]) {
    const entry = readJson(file)["peer.language.note"];
    assert.ok(entry && typeof entry.text === "string" && entry.text.length > 0, file);
    assert.doesNotMatch(entry.text, /⟦/, file);
  }
});
