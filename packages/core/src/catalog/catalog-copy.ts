/**
 * Component-owned copy (the few words a catalog component shows by itself, for example the
 * "Day / Month / Year" labels of ss-date). Everything else a component shows is resolved
 * text handed in by the caller.
 *
 * Strings live in src/copy/<locale>.json (R12). English is the default so the catalog works
 * with no setup; the engine calls setCatalogCopy() with the active locale table at boot, and
 * again when the person changes language. Components listen with onCatalogCopyChange() and draw
 * again, so every word and every Intl month name of one component comes from ONE table (D-54).
 * A missing key renders the key itself, which is loud on screen and in tests, never silent.
 *
 * A text may carry the project's placeholder tokens (⟦P1⟧, text/placeholders.ts). The catalog
 * may not import the engine, so copyText() fills them itself: the i-th distinct token takes
 * params[i], exactly as text/tables.ts checks. Params are inserted as plain text, never parsed.
 */
import en from '../copy/en.json';

type CopyFile = Readonly<Record<string, unknown>>;
type Listener = () => void;

let table: CopyFile = en;
const listeners = new Set<Listener>();

export function setCatalogCopy(next: CopyFile): void {
  table = next;
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` after every setCatalogCopy(). Returns the function that stops it. */
export function onCatalogCopyChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The locale of the active table (meta.locale), or "en" when the table names none. */
export function catalogLocale(): string {
  const meta = table['meta'];
  if (typeof meta === 'object' && meta !== null && 'locale' in meta && typeof meta.locale === 'string') {
    return meta.locale;
  }
  return 'en';
}

const TOKEN = /⟦[NDPT][0-9]+⟧/gu;

function fill(text: string, params: readonly string[]): string {
  const seen: string[] = [];
  return text.replace(TOKEN, (token) => {
    let index = seen.indexOf(token);
    if (index < 0) index = seen.push(token) - 1;
    return params[index] ?? '';
  });
}

export function copyText(key: string, params: readonly string[] = []): string {
  const entry = table[key];
  if (typeof entry === 'object' && entry !== null && 'text' in entry && typeof entry.text === 'string') {
    return fill(entry.text, params);
  }
  return key;
}
