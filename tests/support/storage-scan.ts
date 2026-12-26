/**
 * Looks for a secret in everything a page can keep: localStorage, sessionStorage, cookies, IndexedDB and
 * the runtime's trace. Reports names only, never values (R6, R13): a failing run must not print the key.
 * Used by the red-team spec for the visitor's own AI key (tests/redteam/byok.spec.ts).
 */
import type { Page } from '@playwright/test';

export type Area = 'localStorage' | 'sessionStorage' | 'cookie' | 'indexedDB' | 'trace';
export interface Hit {
  area: Area;
  name: string;
}
export interface Scan {
  hits: Hit[];
  /** Every storage name present (not values), so the report can list what was written. */
  names: Record<Exclude<Area, 'trace'>, string[]>;
  /** False when the runtime does not expose its trace (window.__nsweb), so the trace was not scanned. */
  traceScanned: boolean;
}

export async function scanForSecret(page: Page, secret: string): Promise<Scan> {
  const needles = [secret, encodeURIComponent(secret), btoa(secret)];
  return page.evaluate(async (list): Promise<Scan> => {
    const has = (text: string): boolean => list.some((needle) => text.includes(needle));
    const hits: Hit[] = [];
    const names: Scan['names'] = { localStorage: [], sessionStorage: [], cookie: [], indexedDB: [] };

    for (const [area, store] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]] as const) {
      for (let i = 0; i < store.length; i += 1) {
        const name = store.key(i) ?? '';
        names[area].push(name);
        if (has(name) || has(store.getItem(name) ?? '')) hits.push({ area, name });
      }
    }

    for (const pair of document.cookie.split('; ').filter(Boolean)) {
      const at = pair.indexOf('=');
      const name = at < 0 ? pair : pair.slice(0, at);
      names.cookie.push(name);
      if (has(pair)) hits.push({ area: 'cookie', name });
    }

    // VERIFY IN BROWSER: indexedDB.databases() exists in Chromium and WebKit; Firefox from 126. Skipped where missing.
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
        const label = `${info.name}/${store}`;
        names.indexedDB.push(label);
        const rows = await new Promise<string>((resolve) => {
          const request = db.transaction(store, 'readonly').objectStore(store).getAll();
          request.onsuccess = () => resolve(JSON.stringify(request.result));
          request.onerror = () => resolve('');
        });
        if (has(rows)) hits.push({ area: 'indexedDB', name: label });
      }
      db.close();
    }

    // VERIFY IN RUNTIME: window.__nsweb.trace.export() returns the activity log (runtime/index.js:113, ui.js export).
    const trace = (window as unknown as { __nsweb?: { trace?: { export?: () => unknown } } }).__nsweb?.trace;
    const traceScanned = typeof trace?.export === 'function';
    if (traceScanned && has(JSON.stringify(trace?.export?.() ?? ''))) hits.push({ area: 'trace', name: 'runtime trace export' });
    return { hits, names, traceScanned };
  }, needles);
}

/** The storage the reference runtime keeps for a visitor's key (runtime/byok.js). Its choice, listed not failed on. */
export const RUNTIME_OWNED = /^nsweb[-_]byok/;
