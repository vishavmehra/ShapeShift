/**
 * PF-02, PF-03, PF-04 (performance.md §9.2): three whole hotel bookings in large-simple, each in a fresh context at 4x
 * CPU throttle, driven by tests/fault/support/hotel-flow.ts (no model, no axe between screens). One run feeds three budgets:
 *   PF-02  every screen change (tap to focused h1) at p95 <= SHIPPED_CHANGE_BUDGET_MS
 *   PF-03  the slowest change <= LIVE_LAYOUT_BUDGET_MS. The hotel ships no signed records (attest/records.json), so every
 *          screen takes the live path; the `sig_bad` fault is the same path and needs no injection. The skeleton under
 *          150 ms is NOT measured: no skeleton exists in the product (SLOW_NOTICE_MS and STILL_WORKING_MS are unused).
 *   PF-04  the sandbox axe run per screen at p95 <= AUDIT_BUDGET_MS, from at least ten screens
 * The first change of a run (the mode tap, which loads the engine) belongs to PF-01 and is left out here.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { AUDIT_BUDGET_MS, LIVE_LAYOUT_BUDGET_MS, SHIPPED_CHANGE_BUDGET_MS } from '../../packages/core/src/config/thresholds';
import { driveTo, h1Of } from '../fault/support/hotel-flow';
import { installProbe, readAudits, readProbe, RUNS, throttle, timeAudits } from './support/page';
import { p95, round1, writeResult } from './support/results';

const changes: number[] = [];
const axe: number[] = [];
const show: number[] = [];
const product: number[] = [];
const problems: string[] = [];
let recordsShipped = false;

async function oneBooking(page: Page): Promise<void> {
  await throttle(page);
  await installProbe(page);
  problems.push(...(await timeAudits(page)).problems);
  page.on('response', (r) => { if (r.url().endsWith('/attest/records.json') && r.ok()) recordsShipped = true; });
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  await driveTo(page, 'result');
  const probe = await readProbe(page);
  changes.push(...probe.changes.slice(1).map((c) => c.ms));
  product.push(...probe.productMeasures);
  const audits = await readAudits(page);
  axe.push(...audits.axeMs);
  show.push(...audits.showMs);
}

test.beforeAll(async ({ browser, baseURL }) => {
  for (let run = 0; run < RUNS.bookings; run += 1) {
    const context = await browser.newContext({ baseURL: baseURL ?? '' });
    await oneBooking(await context.newPage());
    await context.close();
  }
});

test('the audit timer found the hotel start file as expected', () => {
  expect(problems).toEqual([]);
});

test('PF-02 shipped screen changes: tap to focused heading at p95 within budget', () => {
  const result = p95(changes);
  writeResult({
    id: 'PF-02', title: 'Screen change, tap to focused h1 (hotel, large-simple, whole booking)', budget: 'each change <= SHIPPED_CHANGE_BUDGET_MS at p95',
    budgetMs: SHIPPED_CHANGE_BUDGET_MS, unit: 'ms', status: result <= SHIPPED_CHANGE_BUDGET_MS ? 'pass' : 'fail', n: changes.length, p95: round1(result), max: round1(Math.max(...changes)),
    samples: changes.map(round1), productMeasures: product, recordsShipped,
    ...(recordsShipped ? {} : { note: 'the hotel ships no signed audit records, so no screen is a "shipped" plan yet: every change includes the live audit' }),
  });
  expect(changes.length, 'screen changes timed').toBeGreaterThanOrEqual(10);
  expect(result, `p95 of ${changes.length} changes, ms`).toBeLessThanOrEqual(SHIPPED_CHANGE_BUDGET_MS);
});

test('PF-03 the live path: the slowest change is within the live layout budget', () => {
  const worst = Math.max(...changes);
  writeResult({
    id: 'PF-03', title: 'Live layout including audit (no signed record: sig_bad path)', budget: 'live layout <= LIVE_LAYOUT_BUDGET_MS; skeleton <= 150 ms',
    budgetMs: LIVE_LAYOUT_BUDGET_MS, unit: 'ms', status: worst <= LIVE_LAYOUT_BUDGET_MS ? 'pass' : 'fail', n: changes.length, p95: round1(p95(changes)), max: round1(worst),
    recordsShipped, skeleton: 'not measured: the product has no skeleton',
    note: 'the 6 s half only; the skeleton half has no product behind it (no skeleton element, no copy key, SLOW_NOTICE_MS unused)',
  });
  expect(worst, 'slowest change, ms').toBeLessThanOrEqual(LIVE_LAYOUT_BUDGET_MS);
});

test('PF-04 the sandbox audit of each screen is within budget (p95, at least ten screens)', () => {
  const result = p95(axe);
  writeResult({
    id: 'PF-04', title: 'Sandbox axe run per screen', budget: 'audit <= AUDIT_BUDGET_MS per screen at p95',
    budgetMs: AUDIT_BUDGET_MS, unit: 'ms', status: axe.length >= 10 && result <= AUDIT_BUDGET_MS ? 'pass' : 'fail', n: axe.length, p95: round1(result), max: round1(Math.max(...axe)),
    samples: axe.map(round1), showP95Ms: round1(p95(show)), note: 'axe run only; showP95Ms is render + audit + swap of the same screens',
  });
  expect(axe.length, 'screens audited').toBeGreaterThanOrEqual(10);
  expect(result, `p95 of ${axe.length} audits, ms`).toBeLessThanOrEqual(AUDIT_BUDGET_MS);
});
