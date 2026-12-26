// BROWSER ONLY. The page's language and title follow the screen shown (WCAG 3.1.1, 2.4.2; dom/lang-title.ts):
// "Heading - Site" in the language of the copy, and the page's own values back for "Show original" (S-51).
// The heading is the text already on the screen and the join is a copy key: nothing here writes words.
import type { Tree } from '../compile/render/tree';
import { captureMeta, headingOf, langOf, restoreMeta, setPageMeta, titleOf } from '../dom/lang-title';
import type { CopyKey, CopyTable } from '../types';

const JOIN_KEY = 'title.join' as CopyKey;

export interface PageMeta {
  /** A screen was committed: set the language of its copy and the title from its h1. */
  show(tree: Tree, copy: CopyTable): void;
  /** The page as the site made it. */
  restore(): void;
}

/** Captures the page's own language and title now: call before the first shaped screen. */
export function createPageMeta(doc: Document): PageMeta {
  const original = captureMeta(doc);
  return {
    show(tree, copy) {
      const join = copy.entries.get(JOIN_KEY)?.text;
      setPageMeta(doc, { lang: langOf(copy.meta.locale), ...(join === undefined ? {} : { title: titleOf(headingOf(tree), original.title, join) }) });
    },
    restore: () => restoreMeta(doc, original),
  };
}
