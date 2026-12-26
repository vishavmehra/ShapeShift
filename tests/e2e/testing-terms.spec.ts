/**
 * The testing terms are true (tests/support/testing-terms.ts; gap T-524, docs/glossary.md §11A, docs/testing.md §4.1, docs/audit.md §6C).
 * No browser: it reads files. Every term, property id and red-team id in the documents has a row; every row's file exists and still holds the
 * phrase it is cited by; the protected invariant property tests each keep at least two property runs and a test that names a failing case.
 * A row with a `gap` is listed in the report, not hidden.
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { INVARIANT_FILES, PROPERTIES, RED_TEAM, TERMS } from '../support/testing-terms';
import type { Evidence } from '../support/testing-terms';

const root = new URL('../../', import.meta.url);
const path = (file: string): string => decodeURIComponent(new URL(file, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const read = (file: string): string => readFileSync(path(file), 'utf8');
/** The part of a document between two headings. */
const between = (doc: string, from: string, to: string): string => doc.slice(doc.indexOf(from), doc.indexOf(to, doc.indexOf(from) + from.length));

function provesItself(rows: readonly Evidence[], group: string): void {
  for (const row of rows) {
    test(`${group} ${row.id}: ${row.file} holds "${row.mention}"`, () => {
      expect(existsSync(path(row.file)), `${row.file} exists`).toBe(true);
      expect(read(row.file), `${row.file} holds "${row.mention}"`).toContain(row.mention);
    });
  }
}
provesItself(PROPERTIES, 'property');
provesItself(TERMS, 'term');
provesItself(RED_TEAM, 'red team');

test('every PR-nn of testing.md 4.1 has a row', () => {
  const file = path('docs/testing.md');
  test.skip(!existsSync(file), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const named = [...new Set(between(readFileSync(file, 'utf8'), '## 4.1 Properties list', '## 4.2').match(/^\| (PR-\d+) \|/gm)?.map((s) => s.slice(2, -2)) ?? [])];
  expect(named.length, 'ids found in the table').toBeGreaterThanOrEqual(19);
  expect(named.filter((id) => !PROPERTIES.some((p) => p.id === id)), 'properties with no row').toEqual([]);
});

test('every term of glossary 11A has a row', () => {
  const file = path('docs/glossary.md');
  test.skip(!existsSync(file), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const table = between(readFileSync(file, 'utf8'), '# 11A. Testing terms', '# 11B.');
  const named = [...table.matchAll(/^\| ([^|]+) \| /gm)].map((m) => (m[1] ?? '').trim()).filter((t) => t !== 'Term' && !t.startsWith('---'));
  expect(named.length, 'terms found in the table').toBeGreaterThanOrEqual(15);
  expect(named.filter((t) => !TERMS.some((row) => row.id === t)), 'terms with no row').toEqual([]);
});

test('every RT-nn of audit.md 6C that is named in a table has a row', () => {
  const file = path('docs/audit.md');
  test.skip(!existsSync(file), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const named = [...new Set(readFileSync(file, 'utf8').match(/^\| (RT-(?:0\d|10)) \|/gm)?.map((s) => s.slice(2, -2)) ?? [])];
  expect(named.length, 'RT-01 to RT-10 in the table').toBe(10);
  expect(named.filter((id) => !RED_TEAM.some((r) => r.id === id)), 'red-team items with no row').toEqual([]);
});

for (const { invariant, file } of INVARIANT_FILES) {
  test(`protected ${invariant}: ${file} keeps two property runs and a test that names a failing case`, () => {
    expect(existsSync(path(file)), `${file} exists`).toBe(true);
    const text = read(file);
    expect((text.match(/fc\.assert\(/g) ?? []).length, 'property runs (fc.assert)').toBeGreaterThanOrEqual(2);
    expect((text.match(/\bit\([^\n]*(fail|reject|negative|refus|caught|violat|never)/gi) ?? []).length, 'tests whose title names a failing case').toBeGreaterThanOrEqual(1);
    expect(text, 'no skipped or todo test').not.toMatch(/\b(it|describe|test)\.(skip|todo)\(/);
  });
}

test('the rows that are not the term itself say why', () => {
  const gaps = [...TERMS, ...RED_TEAM, ...PROPERTIES].filter((r) => r.gap !== undefined);
  for (const g of gaps) expect((g.gap ?? '').length, `${g.id} gap note`).toBeGreaterThan(20);
  test.info().annotations.push({ type: 'not-the-term-itself', description: gaps.map((g) => g.id).join(', ') });
});
