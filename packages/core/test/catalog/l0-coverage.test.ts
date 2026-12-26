// A component cannot ship without its L0 checks (testing.md §1, §5): every catalog element file has a row in
// l0-components.ts or a named suite of its own, and every row's own suite really holds the axe and reflow checks.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { L0, OWN_SUITE } from './l0-components';

const ROOT = new URL('../../../../', import.meta.url);
const catalogDir = new URL('packages/core/src/catalog/', ROOT);
/** Elements are the `ss-*.ts` files that are not `-parts` helpers. */
const elements = readdirSync(catalogDir)
  .filter((f) => /^ss-[a-z-]+\.ts$/.test(f) && !f.endsWith('-parts.ts'))
  .map((f) => f.replace(/\.ts$/, ''));

describe('component L0 coverage', () => {
  it('every catalog element has an L0 row or an entry naming its own suite', () => {
    const known = new Set([...L0.map((r) => r.tag), ...Object.keys(OWN_SUITE)]);
    expect(elements.filter((e) => !known.has(e))).toEqual([]);
  });

  it('every row and every entry names something that exists, and no entry is for a removed element', () => {
    for (const row of L0) expect(existsSync(new URL(row.suite, ROOT)), row.suite).toBe(true);
    for (const [tag, where] of Object.entries(OWN_SUITE)) expect(existsSync(new URL(where, ROOT)), `${tag}: ${where}`).toBe(true);
    const all = new Set(elements);
    expect([...L0.map((r) => r.tag), ...Object.keys(OWN_SUITE)].filter((t) => !all.has(t))).toEqual([]);
  });

  it('the suite named by a row holds the axe matrix and the reflow matrix (L0 checks 1 and 2)', () => {
    for (const row of L0) {
      const text = readFileSync(new URL(row.suite, ROOT), 'utf8');
      expect(text, `${row.tag}: axeMatrix`).toMatch(/axeMatrix\(/);
      expect(text, `${row.tag}: reflowMatrix`).toMatch(/reflowMatrix\(/);
    }
  });

  it('a row draws exactly the element it names, once or more', () => {
    const tagsIn = (specs: readonly { tag: string; children?: readonly { tag: string }[] }[]): string[] => specs.flatMap((s) => [s.tag, ...tagsIn((s.children ?? []) as never)]);
    for (const row of L0) expect(tagsIn(row.specs as never), row.tag).toContain(row.tag);
  });
});
