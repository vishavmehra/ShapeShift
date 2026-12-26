// Is a peer's answer in another language than this page? (design-doc S-30 edge case, SB-04.) The Steward never
// translates: the words stay as the site wrote them, the page only says so, and a block it can name carries its
// own `lang` so a screen reader speaks it in the right voice (WCAG 3.1.2).
// ponytail: script (Devanagari, anything else non-Latin) plus a short list of very common English, French, Spanish
// and German words. Another Latin-script language, or a short answer, is not detected and shows no note.
// Upgrade path: a bundled language-id model, never one that sends the text off the device.
const WORDS = Object.fromEntries(
  Object.entries({
    en: "the and is are of to in for with you your this that it be on at as from or",
    fr: "le les des est une pour avec vous votre dans sur que qui pas nous sont",
    es: "los las una para con usted del este esta que están pero también",
    de: "der das und ist ein eine nicht mit für auf von wir sie ich",
  }).map(([code, list]) => [code, new Set(list.split(" "))]),
);

/** A language code (en, fr, es, de, hi), "other" for another script, "latin" for Latin text it cannot place, "" for no letters. */
export function languageOf(text) {
  const count = (re) => text.match(re)?.length ?? 0;
  const letters = count(/\p{L}/gu);
  if (letters === 0) return "";
  if (count(/\p{Script=Devanagari}/gu) * 2 > letters) return "hi";
  if (count(/\p{Script=Latin}/gu) * 2 <= letters) return "other";
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  let best = ["latin", 1]; // one stray word is not enough
  for (const [code, set] of Object.entries(WORDS)) {
    const hits = words.filter((w) => set.has(w)).length;
    if (hits > best[1]) best = [code, hits];
  }
  return best[0];
}

/** True when `text` reads as another language than the page's. `locale` is the page's, such as "en-IN". */
export function differs(text, locale) {
  const code = languageOf(text);
  const page = locale.split("-")[0];
  return code !== "" && code !== page && !(code === "latin" && page === "en"); // unplaced Latin text on an English page: say nothing
}

/** Gives each text block of another language its `lang` when it is known; true when any block differs. */
export function markForeign(root, locale) {
  let any = false;
  for (const block of root.querySelectorAll("ss-text-block")) {
    const text = block.textContent ?? "";
    if (!differs(text, locale)) continue;
    any = true;
    const code = languageOf(text);
    if (code !== "latin" && code !== "other") block.setAttribute("lang", code);
  }
  return any;
}
