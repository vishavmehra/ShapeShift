// Copy that needs nothing from the screen (T-535, performance.md 3.2 "pre-resolve next step's copy during idle time"). A copy key with no placeholder
// resolves to the same words every time for one table, locale and plain/original choice, so the words can be resolved once, before the screen that
// shows them is drawn, and read back by `makeTexts` instead of resolved again. It changes nothing a visitor sees: a key with a placeholder, or one a model
// reworded, is never kept here, and a miss resolves exactly as before. What it holds is the site's own copy text, never a value from the visitor (R6).
import { entryFor, resolveCopy } from '../../text/resolve';
import { tokenNames } from '../../text/tables';
import type { CopyKey, CopyTable, Glossary, SafeText } from '../../types';

/** Resolved words by `slotOf`. One per surface: its copy tables do not change while it lives. */
export type ResolvedCopy = Map<string, SafeText>;

export const slotOf = (locale: string, plain: boolean, key: CopyKey): string => `${locale}\n${plain ? 'plain' : 'original'}\n${key}`;

/** Resolves each key that has no placeholder and is not held yet. A key that is unknown or fails to resolve is left for the screen to fault on, as before. */
export function primeCopy(into: ResolvedCopy, table: CopyTable, glossary: Glossary, locale: string, plain: boolean, keys: readonly CopyKey[]): void {
  for (const key of keys) {
    const slot = slotOf(locale, plain, key);
    const entry = entryFor(table, key, plain);
    if (entry === undefined || tokenNames(entry).size > 0 || into.has(slot)) continue;
    const r = resolveCopy(table, key, { locale, glossary, values: {}, plain });
    if (r.ok) into.set(slot, r.value.text);
  }
}
