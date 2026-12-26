/**
 * PF-16 (T-492, CT-14): a budget constant that no perf spec reads is a number nobody enforces. Reads the sources of the
 * other specs in this folder and fails when one of the performance.md §1 budgets in thresholds.ts is not imported by any of them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { writeResult } from './support/results';

/** performance.md §1 rows that thresholds.ts holds (packages/core/src/config/thresholds.ts "§6 Performance budgets"), and the §9C / assets.md §9D page weights PF-12 reads through support/budgets.ts. */
const BUDGETS = {
  FIRST_SCREEN_BUDGET_MS: 'PF-01',
  SHIPPED_CHANGE_BUDGET_MS: 'PF-02',
  LIVE_LAYOUT_BUDGET_MS: 'PF-03',
  AUDIT_BUDGET_MS: 'PF-04',
  SPOKEN_FIRST_SENTENCE_MS: 'PF-06',
  CORE_GZIP_KB: 'PF-10',
  LONG_TASK_MAX_MS: 'PF-13',
  FIRST_LOAD_KB_NO_PROFILE: 'PF-12',
  FIRST_LOAD_KB_WITH_PROFILE: 'PF-12',
  FIRST_LOAD_REQUESTS_NO_PROFILE: 'PF-12',
  FIRST_LOAD_REQUESTS_WITH_PROFILE: 'PF-12',
  ICONS_MAX_KB: 'PF-12',
  FONTS_MAX_KB: 'PF-12',
} as const;

test('PF-16 every performance budget in thresholds.ts is read by a perf spec', () => {
  const here = new URL('./', import.meta.url);
  const sources = readdirSync(here, { recursive: true })
    .filter((f) => (f.endsWith('.spec.ts') && !f.endsWith('pf-16-budgets-wired.spec.ts')) || /support[\\/]budgets\.ts$/.test(f))
    .map((f) => readFileSync(new URL(f, here), 'utf8'));
  const unread = Object.keys(BUDGETS).filter((name) => !sources.some((s) => new RegExp(`import[^;]*\\b${name}\\b[^;]*thresholds`).test(s)));
  writeResult({
    id: 'PF-16', title: 'Budgets enforced: every performance budget constant is imported by a perf spec', budget: 'no budget constant unused',
    unit: 'count', status: unread.length === 0 ? 'pass' : 'fail', n: Object.keys(BUDGETS).length, max: unread.length, unread,
  });
  expect(unread, 'budget constants no perf spec reads').toEqual([]);
});
