/**
 * A generic PII scan of everything a page can keep (R6, docs/privacy.md §9): localStorage, sessionStorage, cookies and
 * IndexedDB, by shape and by known values. Reports where (area and name), never the value, so a failing run does not
 * print what it found. tests/support/storage-scan.ts looks for one secret; this one looks for "anything that looks like
 * a person's details", so a field nobody thought of is still caught.
 */
import type { Page } from '@playwright/test';

export type PiiArea = 'localStorage' | 'sessionStorage' | 'cookie' | 'indexedDB';
export interface PiiHit {
  area: PiiArea;
  name: string;
  /** Which needle matched: a label, never the text. */
  why: string;
}

/**
 * Shapes of personal details: an e-mail address, and a formatted phone number (a leading + and 8 to 12 digits, or 5 + 5 digits
 * split by a space, dot or dash). A bare run of digits is not flagged: timestamps and ids look the same (ponytail: a phone typed
 * with no separator and no + is only caught as a known value).
 */
export const PII_SHAPES: Readonly<Record<string, string>> = {
  'an e-mail address': '[^\\s"\'<>@]+@[^\\s"\'<>@]+\\.[A-Za-z]{2,}',
  'a phone number': '(?<!\\d)(?:\\+\\d{1,3}[\\s.\\-]?\\d{8,12}|\\d{5}[\\s.\\-]\\d{5})(?!\\d)',
};

/**
 * `known` maps a label to a literal value (a typed name, an e-mail, a seeded profile marker). `allow` lists storage
 * names whose content is the site's own and may hold digits (for example the demo store's timestamps): matched by
 * name, and still scanned for the known values.
 */
export async function scanForPii(page: Page, known: Readonly<Record<string, string>>, allow: readonly string[] = []): Promise<PiiHit[]> {
  return page.evaluate(async ({ shapes, literals, allowed }): Promise<PiiHit[]> => {
    const hits: PiiHit[] = [];
    const rx = Object.entries(shapes).map(([why, source]) => [why, new RegExp(source)] as const);
    const test = (area: PiiArea, name: string, text: string): void => {
      for (const [why, value] of Object.entries(literals)) {
        const forms = [value, encodeURIComponent(value), btoa(unescape(encodeURIComponent(value)))];
        if (forms.some((f) => text.includes(f) || name.includes(f))) hits.push({ area, name, why });
      }
      if (allowed.includes(name)) return;
      for (const [why, re] of rx) if (re.test(text) || re.test(name)) hits.push({ area, name, why });
    };
    for (const [area, store] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]] as const) {
      for (let i = 0; i < store.length; i += 1) {
        const name = store.key(i) ?? '';
        test(area, name, store.getItem(name) ?? '');
      }
    }
    for (const pair of document.cookie.split('; ').filter(Boolean)) {
      const at = pair.indexOf('=');
      test('cookie', at < 0 ? pair : pair.slice(0, at), pair);
    }
    // VERIFY IN BROWSER: indexedDB.databases() exists in Chromium and WebKit, and in Firefox from 126; skipped where missing.
    const databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
    for (const info of databases) {
      if (!info.name) continue;
      const db = await new Promise<IDBDatabase | null>((resolve) => {
        const open = indexedDB.open(info.name as string);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => resolve(null);
      });
      if (!db) continue;
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<string>((resolve) => {
          const request = db.transaction(store, 'readonly').objectStore(store).getAll();
          request.onsuccess = () => resolve(JSON.stringify(request.result));
          request.onerror = () => resolve('');
        });
        test('indexedDB', `${info.name}/${store}`, rows);
      }
      db.close();
    }
    return hits;
  }, { shapes: PII_SHAPES, literals: known, allowed: [...allow] });
}
