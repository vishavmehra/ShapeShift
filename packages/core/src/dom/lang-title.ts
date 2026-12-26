// The page's language and title for the screen now shown (WCAG 3.1.1 Language of Page, 2.4.2 Page Titled).
// Pure functions plus one tiny DOM helper. The shell captures the page's own lang and title before the first
// shaped screen, sets the new ones on every step, and puts the captured ones back for "Show original" (S-51).
// Nothing here writes words: the heading is the text already on the screen, the join comes from copy.
import type { Tree } from '../compile/render/tree';

/** A well-formed BCP-47 tag in canonical form (for example `en-IN`), or null. The engine never guesses a language. */
export function langOf(locale: string): string | null {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? null;
  } catch {
    return null;
  }
}

/** The text of the screen's h1 (a heading node or a review that draws its own), or null. */
export function headingOf(tree: Tree): string | null {
  const own = tree.tag === 'ss-heading' ? (tree.attrs['level'] === '1' ? tree.attrs['text'] : undefined) : tree.tag === 'ss-review' ? tree.attrs['heading'] : undefined;
  if (own !== undefined && own !== '') return own;
  for (const child of tree.children ?? []) {
    const found = headingOf(child);
    if (found !== null) return found;
  }
  return null;
}

/** "Heading – Site": what a tab, a history list and a screen reader's page-title key say. `join` is copy. */
export function titleOf(heading: string | null, site: string, join: string): string {
  const h = (heading ?? '').trim();
  const s = site.trim();
  return h === '' ? s : s === '' || s === h ? h : `${h}${join}${s}`;
}

export interface PageMeta {
  /** Empty means the page set none. */
  readonly lang: string;
  readonly title: string;
}

/** What the page says now. Call once, before the first shaped screen. */
export const captureMeta = (doc: Document): PageMeta => ({ lang: doc.documentElement.lang, title: doc.title });

/** Sets what is given. A null or empty `lang` leaves the language alone: a wrong language is worse than none. */
export function setPageMeta(doc: Document, meta: { readonly lang?: string | null; readonly title?: string }): void {
  if (meta.lang !== undefined && meta.lang !== null && meta.lang !== '' && doc.documentElement.lang !== meta.lang) doc.documentElement.lang = meta.lang;
  if (meta.title !== undefined && meta.title !== '' && doc.title !== meta.title) doc.title = meta.title;
}

/** Back to what `captureMeta` saw, for "Show original". An empty captured value is restored as empty. */
export function restoreMeta(doc: Document, saved: PageMeta): void {
  doc.documentElement.lang = saved.lang;
  doc.title = saved.title;
}
