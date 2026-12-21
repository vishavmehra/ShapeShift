/**
 * Component-owned copy (the few words a catalog component shows by itself, for example the
 * "Day / Month / Year" labels of ss-date). Everything else a component shows is resolved
 * text handed in by the caller.
 *
 * Strings live in src/copy/<locale>.json (R12). English is the default so the catalog works
 * with no setup; the engine calls setCatalogCopy() with the active locale table at boot.
 * A missing key renders the key itself, which is loud on screen and in tests, never silent.
 */
import en from '../copy/en.json';

type CopyFile = Readonly<Record<string, unknown>>;

let table: CopyFile = en;

export function setCatalogCopy(next: CopyFile): void {
  table = next;
}

export function copyText(key: string): string {
  const entry = table[key];
  if (typeof entry === 'object' && entry !== null && 'text' in entry && typeof entry.text === 'string') {
    return entry.text;
  }
  return key;
}
