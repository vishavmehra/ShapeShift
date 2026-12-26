// WCAG 3.1.2 Language of Parts (T-242). The screen wrapper carries the screen's language. A part in another
// language says so: the one way that happens is an English entry standing in for a key a Hindi table lacks
// (F-04, text/fallback.ts). The renderer puts `lang` on that heading, text block or button, and on nothing else.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { withEnglishFallback } from '../../src/text/fallback';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTable, CopyTableFile } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const table = (file: Record<string, unknown>): CopyTable => {
  const r = buildCopyTable(file as unknown as CopyTableFile);
  if (!r.ok) throw new Error('fixture table must build');
  return r.table;
};
const english = table({
  meta: { locale: 'en-IN', version: 1 },
  'step.title': { text: 'Your stay' },
  'step.note': { text: 'Breakfast is included' },
  'step.next': { text: 'Next' },
});
const hindi = table({ meta: { locale: 'hi-IN', version: 1 }, 'step.title': { text: 'आपका ठहराव' } }); // lacks step.note and step.next

const tree = (copy: CopyTable, locale: string): Tree => {
  const env: RenderEnv = { copy, glossary, locale, data: createDataStore(), currencyOf: () => undefined };
  const plan = planOf([
    node({ c: 'ss-heading', level: 1, text: 'step.title' }),
    node({ c: 'ss-text-block', text: 'step.note' }),
    node({ c: 'ss-button', label: 'step.next', variant: 'primary', bind: { action: '$flow.continue' } }),
  ]);
  const r = renderPlan(plan, env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const langs = (t: Tree): Record<string, string | undefined> => Object.fromEntries((t.children ?? []).filter((c) => c.tag !== 'ss-status').map((c) => [c.tag, c.attrs['lang']]));

describe('language of parts', () => {
  it('marks an English stand-in on a Hindi screen, and only the stand-ins', () => {
    const { table: merged } = withEnglishFallback(english, hindi);
    const t = tree(merged, 'hi-IN');
    expect(t.attrs['lang']).toBe('hi-IN'); // the screen
    expect(langs(t)).toEqual({ 'ss-heading': undefined, 'ss-text-block': 'en-IN', 'ss-button': 'en-IN' });
  });

  it('marks nothing when the table is complete (no stand-ins)', () => {
    const full = table({ meta: { locale: 'hi-IN', version: 1 }, 'step.title': { text: 'आपका ठहराव' }, 'step.note': { text: 'नाश्ता शामिल है' }, 'step.next': { text: 'आगे' } });
    const { table: merged } = withEnglishFallback(english, full);
    expect(Object.values(langs(tree(merged, 'hi-IN'))).filter((l) => l !== undefined)).toEqual([]);
  });

  it('marks nothing on an English screen, which is the base language (negative)', () => {
    const { table: merged } = withEnglishFallback(english, english);
    expect(Object.values(langs(tree(merged, 'en-IN'))).filter((l) => l !== undefined)).toEqual([]);
  });

  it('does not mark a stand-in in the same language as the screen (en-GB over en-IN is still English)', () => {
    const british = table({ meta: { locale: 'en-GB', version: 1 }, 'step.title': { text: 'Your stay' } });
    const { table: merged } = withEnglishFallback(english, british);
    expect(Object.values(langs(tree(merged, 'en-GB'))).filter((l) => l !== undefined)).toEqual([]);
  });

  it('a table built from a file never carries lang on an entry (negative: it cannot be written in a copy file)', () => {
    for (const entry of english.entries.values()) expect(entry.lang).toBeUndefined();
  });

  it('whatever is marked is a key the locale lacks, and nothing the locale has is marked (property)', () => {
    const keys = ['step.note', 'step.next'] as const;
    fc.assert(
      fc.property(fc.subarray([...keys]), (have) => {
        const own = table({
          meta: { locale: 'hi-IN', version: 1 },
          'step.title': { text: 'आपका ठहराव' },
          ...Object.fromEntries(have.map((k) => [k, { text: 'हिंदी' }])),
        });
        const t = tree(withEnglishFallback(english, own).table, 'hi-IN');
        const marked = { 'ss-text-block': 'step.note', 'ss-button': 'step.next' } as const;
        for (const [tag, key] of Object.entries(marked)) {
          expect(langs(t)[tag] !== undefined, `${tag} ${key}`).toBe(!(have as readonly string[]).includes(key));
        }
      }),
    );
  });
});
