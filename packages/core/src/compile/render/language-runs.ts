// WCAG 3.1.2 Language of Parts, for English that no copy table owns inside a Hindi screen (T-620, T-625): a room name
// ("Garden room"), a fact ("Roll-in shower"), a reference ("SB-1234"), the brand. The screen says lang="hi-IN", so a
// screen reader would read them with the Hindi voice. This pass wraps each run of Latin letters in
// <span lang="en" data-ss-run> when the text sits under a language whose script is not Latin. It is deterministic:
// no model, no guess about where a text came from, only which letters are on the screen.
//
// BROWSER ONLY for markLanguageRuns and observeLanguageRuns (they take a document); splitRuns is pure.
// Text is only ever moved into text nodes and a span's textContent: no markup is built from strings (R4). Form values and
// aria-label strings cannot carry a language; they are left as they are (a known limit, stated in the accessibility notes).
//
// VERIFY IN BROWSER: that Firefox and WebKit keep the focus ring and the selection when a text node becomes text, a span
// and text; and that the h1 keeps focus after a pass (the pass never replaces an element, only text nodes).
// VERIFY IN BROWSER: MutationObserver over a screen root sees a custom element redraw (an error summary, a status line,
// a language switch) and the pass marks it again.

/** Languages written in a script that is not Latin: English inside them is a foreign run. Not a threshold: a fixed fact about scripts. */
export const NON_LATIN_LANGUAGES: readonly string[] = ['hi'];

const SELECTOR = NON_LATIN_LANGUAGES.map((l) => `[lang|="${l}"]`).join(',');
/** Latin letters, with spaces, hyphens, apostrophes, full stops and digits between them (never at either end). */
const LATIN_RUN = /[A-Za-z][A-Za-z0-9'’.\- ]*[A-Za-z0-9]|[A-Za-z]/gu;
const NON_LATIN_LETTER = /[^\P{L}A-Za-z]/u;
const SHOW_TEXT = 0x4; // NodeFilter.SHOW_TEXT
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'TEMPLATE']);

export interface Run {
  readonly text: string;
  /** True for a run of Latin letters, false for what lies between. */
  readonly latin: boolean;
}

/** `text` cut into runs, in order, joining back to exactly `text`. Pure. */
export function splitRuns(text: string): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(LATIN_RUN)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), latin: false });
    out.push({ text: m[0], latin: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), latin: false });
  return out;
}

/** True when the primary subtag of `tag` is a language in a non-Latin script. */
export const isNonLatin = (tag: string | null): boolean => tag !== null && NON_LATIN_LANGUAGES.includes((tag.split('-')[0] ?? '').toLowerCase());

/**
 * Marks the English runs under `root`. A text counts only when its nearest `lang` is a non-Latin language, so an English
 * screen is left byte for byte as it was, and an already marked run (lang="en") is never touched again.
 */
export function markLanguageRuns(root: ParentNode, doc: Document): void {
  const start = root as Node;
  const startElement = start.nodeType === 1 ? (start as Element) : start.parentElement;
  // Fast path: no non-Latin language on or around the root, and none inside it.
  const inside = startElement?.closest(SELECTOR) ?? root.querySelector(SELECTOR);
  if (inside === null || inside === undefined) return;
  const walker = doc.createTreeWalker(start, SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) texts.push(n as Text);
  for (const node of texts) {
    const parent = node.parentElement;
    const data = node.data;
    if (parent === null || SKIP.has(parent.tagName) || parent.closest('[data-ss-run]') !== null) continue;
    if (!isNonLatin(parent.closest('[lang]')?.getAttribute('lang') ?? null)) continue;
    const runs = splitRuns(data);
    if (!runs.some((r) => r.latin)) continue;
    if (parent.tagName === 'OPTION') {
      // An <option> cannot hold a span: give it the language when every letter in it is Latin.
      if (!NON_LATIN_LETTER.test(data) && !parent.hasAttribute('lang')) parent.setAttribute('lang', 'en');
      continue;
    }
    const pieces = runs.map((r) => {
      if (!r.latin) return doc.createTextNode(r.text);
      const span = doc.createElement('span');
      span.setAttribute('lang', 'en');
      span.setAttribute('data-ss-run', '');
      span.textContent = r.text;
      return span;
    });
    node.replaceWith(...pieces);
  }
}

const WATCH = { childList: true, subtree: true, characterData: true } as const;

/** Marks `root` now and again after anything under it changes (a component redraws, the language switches). Returns the function that stops. */
export function observeLanguageRuns(root: HTMLElement): () => void {
  const doc = root.ownerDocument as Document | undefined; // undefined only for the DOM-free fakes of test/compile/commit-errors.test.ts
  if (doc === undefined) return () => undefined;
  markLanguageRuns(root, doc);
  const View = doc.defaultView?.MutationObserver;
  if (View === undefined) return () => undefined;
  const observer = new View(() => {
    observer.disconnect(); // the pass's own splits must not wake it again
    markLanguageRuns(root, doc);
    observer.observe(root, WATCH);
  });
  observer.observe(root, WATCH);
  return () => observer.disconnect();
}
