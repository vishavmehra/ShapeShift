/**
 * PF-02-shipped (T-401, T-480; performance.md §9.2 PF-02): the SHIPPED path of a screen change, tap to focused heading, at p95 <= SHIPPED_CHANGE_BUDGET_MS.
 * PF-02 (pf-02-04-screens.spec.ts) cannot say this, because the hotel ships no signed audit records yet (the CLI's sign step is not built): every screen it
 * times takes the live audit. This spec makes the records the way tests/redteam does (a key made here, a record for each hash the page computes in a first
 * pass, both files served from the network edge; nothing on disk changes) and then times a whole large-simple booking per run in fresh contexts at 4x CPU throttle:
 *   precondition  no live audit ran in a measured booking: every screen was believed from its record, so the change really is the shipped path
 *   budget        the p95 of the changes (the mode tap that loads the engine is PF-01's and is left out) is within SHIPPED_CHANGE_BUDGET_MS
 * A screen whose plan differs from one pass to the next (a value inside the plan) can never be signed at build time: the precondition then fails and says how many
 * audits ran, which is the finding, not a flaw of the test. Chromium only (CDP throttle). Not run yet.
 */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { SHIPPED_CHANGE_BUDGET_MS } from '../../packages/core/src/config/thresholds';
import { driveTo, h1Of } from '../fault/support/hotel-flow';
import { countLiveAudits, learnDigests, serveRecords } from '../redteam/support/forge';
import { installProbe, readProbe, RUNS, throttle } from './support/page';
import { p95, round1, writeResult } from './support/results';

const hashes: string[] = [];
const changes: number[] = [];
const liveAuditsPerBooking: number[] = [];
let recordsServed = 0;

async function startBooking(page: Page): Promise<void> {
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
}

/** The first pass: a whole booking at full speed to learn every hash the page computes. */
async function learn(browser: Browser, baseURL: string): Promise<void> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const learned = await learnDigests(page);
  await startBooking(page);
  await driveTo(page, 'result');
  hashes.push(...(await learned()));
  await context.close();
}

/** One measured booking: records served for every learned hash, the probe on, the CPU throttled. */
async function measured(browser: Browser, baseURL: string): Promise<void> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await throttle(page);
  await installProbe(page);
  recordsServed = (await serveRecords(page, 'valid', hashes)).plans;
  const live = countLiveAudits(page);
  await startBooking(page);
  await driveTo(page, 'result');
  changes.push(...(await readProbe(page)).changes.slice(1).map((c) => c.ms));
  liveAuditsPerBooking.push(live());
  await context.close();
}

test.beforeAll(async ({ browser, baseURL }) => {
  await learn(browser, baseURL ?? '');
  for (let run = 0; run < RUNS.bookings; run += 1) await measured(browser, baseURL ?? '');
});

test('PF-02-shipped the pass learned some hashes, so there is something to sign', () => {
  expect(hashes.length, 'SHA-256 hashes the page computed in the first booking').toBeGreaterThan(0);
  expect(recordsServed, 'records served in the measured bookings').toBe(hashes.length);
});

test('PF-02-shipped every screen of a measured booking was believed from its record (no live audit ran)', () => {
  expect(liveAuditsPerBooking, 'live audits per measured booking (a plan that differs between passes cannot be signed at build time)').toEqual(liveAuditsPerBooking.map(() => 0));
});

test('PF-02-shipped tap to focused heading on the shipped path: p95 within budget', () => {
  const result = p95(changes);
  const shipped = liveAuditsPerBooking.every((n) => n === 0);
  writeResult({
    id: 'PF-02-shipped', title: 'Screen change, tap to focused h1, from signed records (hotel, large-simple, whole booking)', budget: 'each shipped change <= SHIPPED_CHANGE_BUDGET_MS at p95',
    budgetMs: SHIPPED_CHANGE_BUDGET_MS, unit: 'ms', status: shipped && result <= SHIPPED_CHANGE_BUDGET_MS ? 'pass' : 'fail', n: changes.length, p95: round1(result),
    max: round1(Math.max(...changes)), samples: changes.map(round1), liveAuditsPerBooking, recordsServed,
    note: 'records are made by the test (tests/redteam/support/forge.ts), not signed by the build: the CLI sign step is not built; the timing is the product\'s own path when it believes a record',
  });
  expect(changes.length, 'screen changes timed').toBeGreaterThanOrEqual(10);
  expect(shipped, 'every measured screen came from a record').toBe(true);
  expect(result, `p95 of ${changes.length} shipped changes, ms`).toBeLessThanOrEqual(SHIPPED_CHANGE_BUDGET_MS);
});
