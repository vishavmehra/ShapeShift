/**
 * PF-23 (performance.md §9A Core Web Vitals, lab values): LCP, TBT, CLS and INP of the hotel at the 4x CPU throttle, one cold load of the
 * original page and then one whole large-simple booking in the same page.
 *   LCP  the largest contentful paint of the cold load (the original page; no mode chosen)
 *   TBT  the blocking time of the tasks over 50 ms that start after the first contentful paint, up to the page being quiet (an approximation of the
 *        lab metric: it ends at network idle, not at "time to interactive")
 *   CLS  layout shifts without recent input over the load and the booking (the click that opens the first shaped screen is input; shifts it
 *        causes within 500 ms are not counted by the browser, the ones after it are)
 *   INP  the longest interaction of the booking (Event Timing entries with an interactionId; the shaped screens' budget is the shipped-change one)
 * Chromium only. The window is a desktop one (no phone emulation): the "mid mobile" reference device is approximated by the throttle alone.
 * Numbers only (R6). Each figure is a result of its own so a miss on one does not hide the others.
 */
import { expect, test } from '@playwright/test';
import { driveTo, h1Of } from '../fault/support/hotel-flow';
import { CLS_MAX, INP_SHAPED_MAX_MS, LCP_MAX_MS, TBT_MAX_MS } from './support/budgets';
import { throttle } from './support/page';
import { round1, writeResult } from './support/results';

/** Content-free observers, installed before any script of the page runs. */
const OBSERVE = (): void => {
  interface Vitals { lcp: number; cls: number; interactions: number[]; fcp: number; long: { start: number; ms: number }[] }
  const v: Vitals = { lcp: 0, cls: 0, interactions: [], fcp: 0, long: [] };
  (window as unknown as { __ssVitals: Vitals }).__ssVitals = v;
  const watch = (type: string, onEntry: (e: PerformanceEntry & Record<string, unknown>) => void, extra: { durationThreshold?: number } = {}): void => {
    try {
      // VERIFY IN CHROMIUM: 'largest-contentful-paint', 'layout-shift', 'event' (interactionId, durationThreshold), 'paint' and 'longtask' entry types
      new PerformanceObserver((list) => list.getEntries().forEach((e) => onEntry(e as PerformanceEntry & Record<string, unknown>))).observe({ type, buffered: true, ...extra });
    } catch { /* an entry type this engine lacks leaves its figure at 0: the result says "unmeasured" */ }
  };
  watch('largest-contentful-paint', (e) => { v.lcp = e.startTime; });
  watch('paint', (e) => { if (e.name === 'first-contentful-paint') v.fcp = e.startTime; });
  watch('layout-shift', (e) => { if (e['hadRecentInput'] !== true) v.cls += Number(e['value']); });
  watch('event', (e) => { if (Number(e['interactionId']) > 0) v.interactions.push(e.duration); }, { durationThreshold: 16 });
  watch('longtask', (e) => { v.long.push({ start: e.startTime, ms: e.duration }); });
};

interface Read { lcp: number; cls: number; interactions: number[]; fcp: number; long: { start: number; ms: number }[] }
const visit: { home?: Read; booking?: Read; reachedResult: boolean } = { reachedResult: false };
const BLOCKING_FROM_MS = 50; // a task longer than this blocks (the definition of a long task, not a product number)

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL ?? '' });
  const page = await context.newPage();
  await throttle(page);
  await page.addInitScript(OBSERVE);
  const read = (): Promise<Read> => page.evaluate(() => structuredClone((window as unknown as { __ssVitals: Read }).__ssVitals));
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1_000); // late paints and shifts of the load
  visit.home = await read();
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  visit.reachedResult = await driveTo(page, 'result').then(() => true, () => false);
  visit.booking = await read();
  await context.close();
});

const need = (r: Read | undefined): Read => {
  if (r === undefined) throw new Error('PF-23 has no reading: the visit failed');
  return r;
};

test('PF-23 LCP of the cold load', () => {
  const lcp = need(visit.home).lcp;
  writeResult({ id: 'PF-23-lcp', title: 'Largest contentful paint, original hotel page (4x)', budget: 'LCP <= 2.0 s', budgetMs: LCP_MAX_MS, unit: 'ms', status: lcp > 0 && lcp <= LCP_MAX_MS ? 'pass' : 'fail', n: 1, p95: round1(lcp), max: round1(lcp) });
  expect(lcp, 'LCP in ms (0 means the engine reported none)').toBeGreaterThan(0);
  expect(lcp, 'LCP in ms').toBeLessThanOrEqual(LCP_MAX_MS);
});

test('PF-23 TBT of the cold load', () => {
  const home = need(visit.home);
  const tbt = home.long.filter((t) => t.start >= home.fcp).reduce((sum, t) => sum + Math.max(0, t.ms - BLOCKING_FROM_MS), 0);
  writeResult({
    id: 'PF-23-tbt', title: 'Total blocking time, original hotel page (4x)', budget: 'TBT <= 150 ms', budgetMs: TBT_MAX_MS, unit: 'ms', status: home.fcp > 0 && tbt <= TBT_MAX_MS ? 'pass' : 'fail', n: home.long.length, p95: round1(tbt), max: round1(tbt),
    note: 'tasks over 50 ms after the first contentful paint, up to network idle: an approximation of the lab metric',
  });
  expect(home.fcp, 'first contentful paint in ms (0 means none was reported)').toBeGreaterThan(0);
  expect(tbt, 'total blocking time in ms').toBeLessThanOrEqual(TBT_MAX_MS);
});

test('PF-23 CLS over the load and the booking', () => {
  const cls = need(visit.booking).cls;
  writeResult({ id: 'PF-23-cls', title: 'Cumulative layout shift, load and whole booking (4x)', budget: 'CLS <= 0.05', unit: 'count', status: cls <= CLS_MAX ? 'pass' : 'fail', n: 1, p95: Math.round(cls * 1000) / 1000, max: Math.round(cls * 1000) / 1000, budgetCount: CLS_MAX });
  expect(cls, 'cumulative layout shift').toBeLessThanOrEqual(CLS_MAX);
});

test('PF-23 INP of the booking', () => {
  const b = need(visit.booking);
  const inp = Math.max(0, ...b.interactions);
  writeResult({
    id: 'PF-23-inp', title: 'Longest interaction of a whole shaped booking (4x)', budget: 'INP <= 100 ms on a shaped screen', budgetMs: INP_SHAPED_MAX_MS, unit: 'ms', status: b.interactions.length > 0 && inp <= INP_SHAPED_MAX_MS ? 'pass' : 'fail',
    n: b.interactions.length, p95: round1(inp), max: round1(inp), reachedResult: visit.reachedResult,
    note: 'Event Timing durations are rounded to 8 ms; with fewer than 50 interactions INP is the longest one',
  });
  expect(visit.reachedResult, 'the booking reached its result').toBe(true);
  expect(b.interactions.length, 'interactions seen').toBeGreaterThan(0);
  expect(inp, 'longest interaction in ms').toBeLessThanOrEqual(INP_SHAPED_MAX_MS);
});
