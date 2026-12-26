/**
 * The map from flow.md sequences to tests is true (tests/support/sequences.ts; T-438): every sequence ID that flow.md names has a row, every
 * row's file exists and still holds the phrase it is cited by. No browser: it reads the files. Sequences proved only off the hotel are listed
 * in the report as an annotation, not hidden.
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { NOT_ON_THE_HOTEL, SEQUENCES } from '../support/sequences';

const root = new URL('../../', import.meta.url);
const path = (file: string): string => decodeURIComponent(new URL(file, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');

test('every sequence ID in flow.md has a row', () => {
  const flow = path('docs/flow.md');
  test.skip(!existsSync(flow), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const named = [...new Set(readFileSync(flow, 'utf8').match(/\bS-\d\d[a-e]?\b/g) ?? [])];
  const rows = new Set(SEQUENCES.map((row) => row.id));
  expect(named.filter((id) => !rows.has(id)), 'sequences with no row').toEqual([]);
});

for (const row of SEQUENCES) {
  test(`${row.id}: ${row.kind} evidence in ${row.file}`, () => {
    expect(existsSync(path(row.file)), `${row.file} exists`).toBe(true);
    expect(readFileSync(path(row.file), 'utf8'), `${row.file} holds "${row.mention}"`).toContain(row.mention);
  });
}

test('sequences not proved on the hotel say why', () => {
  for (const gap of NOT_ON_THE_HOTEL) expect(gap.note.length, `${gap.id} note`).toBeGreaterThan(20);
  test.info().annotations.push({ type: 'not-on-the-hotel', description: NOT_ON_THE_HOTEL.map((g) => g.id).join(', ') });
});
