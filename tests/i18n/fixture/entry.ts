/**
 * Test-only bundle entry (never shipped): the real catalog, render, mount and commit with the Hindi
 * core and hotel copy tables and the hotel glossary, locale hi-IN. The spec hands in a plan, a few
 * extra copy rows and the data; everything on screen comes from the tables.
 */
import { setCatalogCopy } from '../../../packages/core/src/catalog/catalog-copy';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import { createCommitter } from '../../../packages/core/src/compile/commit';
import { mountScreen, renderPlan } from '../../../packages/core/src/compile/render';
import { createDataStore } from '../../../packages/core/src/data/store';
import { buildCopyTable } from '../../../packages/core/src/text/tables';
import type { CopyTableFile, JsonValue, ScreenPlan } from '../../../packages/core/src/types';
import coreHi from '../../../packages/core/src/copy/hi.json';
import hotelHi from '../../../sites/hotel/copy/hi.json';
import glossary from '../../../sites/hotel/glossary.json';

const LOCALE = 'hi-IN';
const MONEY = new Set(['pricePerNight', 'roomCost', 'cleaningFee', 'total']);

export interface ShowSpec {
  readonly plan: ScreenPlan;
  /** Extra Hindi rows for this screen only (review line terms). */
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly data: Readonly<Record<string, JsonValue>>;
  readonly generation: number;
}
export interface ShowResult {
  readonly outcome: string;
  readonly errors: readonly string[];
}

declare global {
  interface Window {
    ssHi: { show(spec: ShowSpec): ShowResult; keys(): string[] };
  }
}

registerCatalog({ announceMinGapMs: 0 });
const root = document.getElementById('ss-root') as HTMLElement;
const original = document.getElementById('original') as HTMLElement;
const committer = createCommitter({ root, original });
const merged = (extra: ShowSpec['extra']): Record<string, unknown> => ({ ...coreHi, ...hotelHi, ...extra });

window.ssHi = {
  keys: () => Object.keys(merged(undefined)).filter((k) => k !== 'meta'),
  show(spec) {
    const file = merged(spec.extra);
    setCatalogCopy(file); // the words a component shows by itself, and the Intl month names, from the same table
    const built = buildCopyTable(file as unknown as CopyTableFile);
    if (!built.ok) return { outcome: 'render-error', errors: built.errors.map((e) => e.detail) };
    const store = createDataStore();
    for (const [k, v] of Object.entries(spec.data)) store.put(k as never, v);
    const rendered = renderPlan(spec.plan, {
      copy: built.table,
      glossary: glossary as never,
      locale: LOCALE,
      data: store,
      currencyOf: (leaf) => (MONEY.has(leaf) ? 'INR' : undefined),
    });
    if (!rendered.ok) return { outcome: 'render-error', errors: rendered.errors.map((e) => e.detail) };
    const mounted = mountScreen(document, rendered.value);
    if (!mounted.ok) return { outcome: 'mount-error', errors: mounted.errors.map((e) => e.detail) };
    return { outcome: committer.commit(mounted.value, spec.generation), errors: [] };
  },
};
