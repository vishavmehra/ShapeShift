/**
 * The fault matrix is true (tests/fault/support/matrix.ts): every fault in bugs.md §4B has at least one row, every row's file exists and
 * still holds the phrase it is cited by, and every `gap` says what is missing. No browser: it reads the files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { BUGS_4B_NAMES, MATRIX } from './support/matrix';

const root = new URL('../../', import.meta.url);
const path = (file: string): string => decodeURIComponent(new URL(file, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const textOf = (file: string): string => readFileSync(path(file), 'utf8');

test('every fault name in bugs.md section 4B has a row', () => {
  const named = new Set(MATRIX.map((row) => row.fault));
  expect(BUGS_4B_NAMES.filter((name) => !named.has(name)), 'faults with no row').toEqual([]);
});

for (const row of MATRIX.filter((r) => r.kind !== 'gap')) {
  test(`${row.fault}${row.flow ? ` (${row.flow})` : ''}: ${row.kind} evidence in ${row.file}, "${row.mention}"`, () => { // the phrase is in the title: two rows may cite one file for two tests
    expect(existsSync(path(row.file)), `${row.file} exists`).toBe(true);
    expect(textOf(row.file), `${row.file} holds "${row.mention}"`).toContain(row.mention);
  });
}

test('every gap names what is missing', () => {
  const gaps = MATRIX.filter((r) => r.kind === 'gap');
  for (const gap of gaps) expect((gap.note ?? '').length, `${gap.fault} gap note`).toBeGreaterThan(20);
  test.info().annotations.push({ type: 'gaps', description: gaps.map((g) => g.fault).join(', ') });
});

test('the names in the matrix are the names the code can inject (debug/fault.ts), none missing and none extra', () => {
  const source = textOf('packages/core/src/debug/fault.ts');
  const list = /FAULT_IDS\s*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? '';
  const injectable = [...list.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
  expect([...injectable].sort(), 'FAULT_IDS in fault.ts against BUGS_4B_NAMES in matrix.ts').toEqual([...BUGS_4B_NAMES].sort());
});

test('flow.md §12 F-01 to F-10 each have a row, and nothing else claims an F number', () => {
  const rows = new Set(MATRIX.flatMap((row) => (row.flow === undefined ? [] : [row.flow])));
  const wanted = Array.from({ length: 10 }, (_, i) => `F-${String(i + 1).padStart(2, '0')}`);
  expect(wanted.filter((id) => !rows.has(id)), 'failure sequences with no row').toEqual([]);
  expect([...rows].filter((id) => !wanted.includes(id)), 'rows naming an F number flow.md does not have').toEqual([]);
});

test('docs: bugs.md §4B lists the same fifteen names, flow.md §12 the same ten sequences', () => {
  const bugs = path('docs/bugs.md');
  const flow = path('docs/flow.md');
  test.skip(!existsSync(bugs) || !existsSync(flow), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const section = /# 4B\.[\s\S]*?(?=\n# |\n## |$)/.exec(readFileSync(bugs, 'utf8').replace(/\r/g, ''))?.[0] ?? '';
  const named = [...section.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]);
  expect([...named].sort(), 'names in bugs.md §4B').toEqual([...BUGS_4B_NAMES].sort());
  const fs = [...new Set(readFileSync(flow, 'utf8').match(/^\| F-\d\d \|/gm) ?? [])].map((x) => x.slice(2, 6));
  expect(fs, 'F rows in flow.md').toHaveLength(10);
});
