/**
 * PF-99 (gap T-363, performance.md §9.3): the results-log row, ready to paste at the final pass. Runs last in the perf suite (file order, one worker),
 * reads `.cache/conformance/perf.json` as the specs before it left it, and writes `.cache/conformance/perf-results-row.txt`. No browser, no result of its own.
 * What it proves: the formatter prints only the entry's own numbers and says "no result" or "not run" in words (the first three tests, on made-up entries);
 * every figure in the written row is a number from perf.json (the last test, on the real file). The commit is a marker for the lead.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { cell, COMMIT_MARKER, logRow, LOG_COLUMNS } from './support/results-log';
import type { PerfEntry } from './support/results-log';

const DIR = fileURLToPath(new URL('../../.cache/conformance/', import.meta.url));

test('cell: figure, budget, verdict; "not run" and "no result" in words; a busy host is flagged', () => {
  const ms: PerfEntry = { id: 'PF-02', status: 'fail', unit: 'ms', p95: 1885.4, max: 2100, budgetMs: 100 };
  expect(cell(ms)).toBe('p95 1,885.4 ms (100) fail');
  expect(cell({ id: 'PF-03', status: 'pass', unit: 'ms', max: 1995, budgetMs: 6000 })).toBe('max 1,995 ms (6,000) pass');
  expect(cell({ id: 'PF-10', status: 'pass', unit: 'bytes', p95: 96105, budgetBytes: 122880 })).toBe('p95 96,105 B (122,880) pass');
  expect(cell({ id: 'PF-08', status: 'not-run' })).toBe('not run');
  expect(cell(undefined)).toBe('no result');
  expect(cell({ ...ms, noisyHost: true })).toBe('p95 1,885.4 ms (100) fail [busy host]');
});

test('logRow: one cell per column of the table, the newest date, the throttle and busy share from PF-01, the commit left as a marker', () => {
  const { row, also } = logRow({
    'PF-01': { id: 'PF-01', status: 'fail', unit: 'ms', p95: 5528, budgetMs: 400, throttle: 4, hostBusyPercent: 100, measuredAt: '2026-12-22T10:00:00.000Z' },
    'PF-02': { id: 'PF-02', status: 'pass', unit: 'ms', p95: 80, budgetMs: 100, measuredAt: '2026-12-23T09:00:00.000Z' },
    'PF-12': { id: 'PF-12', status: 'fail', unit: 'bytes', p95: 477394, budgetBytes: 307200 },
  });
  expect(row.startsWith('| 2026-12-23 | ')).toBe(true);
  expect(row).toContain(`${COMMIT_MARKER}, Chromium, 4x CPU throttle, host 100% busy`);
  expect(row.split(' | '), 'a date, a build and one cell per column').toHaveLength(2 + LOG_COLUMNS.length);
  expect(row).toContain('no result'); // PF-03 and the others that were not in the file
  expect(also).toEqual(['PF-12: p95 477,394 B (307,200) fail']);
});

test('logRow on an empty file prints words, never a number', () => {
  const { row, also } = logRow({});
  expect(row).toBe(`| no date | ${COMMIT_MARKER}, Chromium, unknown CPU throttle, host unknown busy | ${LOG_COLUMNS.map(() => 'no result').join(' | ')} |`);
  expect(also).toEqual([]);
});

test('the real file: the row is written, and every figure in it is a number the file holds', () => {
  const file = `${DIR}perf.json`;
  test.skip(!existsSync(file), 'no perf.json yet: run the perf suite first');
  const raw = readFileSync(file, 'utf8');
  const entries = (JSON.parse(raw) as { results: Record<string, PerfEntry> }).results;
  const { row, also } = logRow(entries);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}perf-results-row.txt`, `${[row, '', 'Also from that run:', ...also].join('\n')}\n`);
  const cells = row.split(' | ').slice(2).concat(also.map((l) => l.slice(l.indexOf(': ') + 2)));
  for (const c of cells) {
    for (const figure of c.replace(/\[busy host\]/, '').match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
      expect(raw, `"${figure}" in "${c}" is a number of perf.json`).toContain(figure.replaceAll(',', ''));
    }
  }
});
