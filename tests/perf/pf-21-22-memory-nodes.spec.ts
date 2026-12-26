/**
 * PF-21 and PF-22 (performance.md §9B memory budgets; §3.2 "at most 300 DOM nodes per screen"), one whole large-simple booking read two ways.
 *   PF-21  after the booking and a forced garbage collection, the page's JS heap is at most HEAP_MAX_BYTES, and the FlowStore holds at
 *          most FLOW_EVENTS_MAX events. (The in-memory plan count of §9B "70 plans" is not measured: the shell runs no plan cache, so
 *          there is no count to read; packages/core/test/layout/cache.test.ts holds the cache's own cap. See the b9b register notes.)
 *   PF-22  every shaped screen of the booking holds at most SCREEN_NODES_MAX elements inside #ss-root (the largest is recorded)
 * Chromium only (CDP). No throttle: heap and node counts do not depend on it. Numbers only (R6): no screen text, no typed value.
 */
import { expect, test } from '@playwright/test';
import { FLOW_EVENTS_MAX } from '../../packages/core/src/config/thresholds';
import { driveTo, h1Of } from '../fault/support/hotel-flow';
import { exposeShell } from '../support/expose';
import { HEAP_MAX_BYTES, SCREEN_NODES_MAX } from './support/budgets';
import { writeResult } from './support/results';

/** Largest element count seen inside the shaped root, sampled at every change of the screen's h1 by a mutation observer (in the page, content-free). */
const WATCH_NODES = (): void => {
  const w = window as unknown as { __ssNodes: number[] };
  w.__ssNodes = [];
  const sample = (): void => {
    const root = document.getElementById('ss-root');
    if (root !== null && root.querySelector('h1') !== null) w.__ssNodes.push(root.querySelectorAll('*').length);
  };
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; sample(); });
  }).observe(document, { childList: true, subtree: true });
};

const visit: { heapBytes: number; events: number; nodes: number[]; reachedResult: boolean } = { heapBytes: -1, events: -1, nodes: [], reachedResult: false };

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL ?? '' });
  const page = await context.newPage();
  await page.addInitScript(WATCH_NODES);
  await exposeShell(page, 'pf21-sentinel-not-typed');
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  visit.reachedResult = await driveTo(page, 'result').then(() => true, () => false);
  // VERIFY IN CHROMIUM: HeapProfiler.collectGarbage and Performance.getMetrics { JSHeapUsedSize } (bytes, the page's main isolate)
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  visit.heapBytes = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? -1;
  visit.events = await page.evaluate(() => window.__b18Shell.boot?.site.store.events().length ?? -1);
  visit.nodes = await page.evaluate(() => (window as unknown as { __ssNodes: number[] }).__ssNodes);
  await context.close();
});

test('PF-21 the page heap and the FlowStore stay inside the memory budgets after a whole booking', () => {
  const ok = visit.heapBytes >= 0 && visit.heapBytes <= HEAP_MAX_BYTES && visit.events >= 0 && visit.events <= FLOW_EVENTS_MAX;
  writeResult({
    id: 'PF-21', title: 'Memory after a whole booking (hotel, large-simple): JS heap and FlowStore events', budget: 'JS heap <= 15 MB; FlowStore <= FLOW_EVENTS_MAX events',
    unit: 'bytes', status: ok ? 'pass' : 'fail', n: 1, p95: visit.heapBytes, max: visit.heapBytes, budgetBytes: HEAP_MAX_BYTES, flowEvents: visit.events, flowEventsMax: FLOW_EVENTS_MAX,
    reachedResult: visit.reachedResult, throttle: 1,
    note: 'one forced collection, then the main isolate\'s used heap; the audit frame is a separate document and axe (+10 to 20 MB) is loaded only for a live audit',
  });
  expect(visit.reachedResult, 'the booking reached its result').toBe(true);
  expect(visit.heapBytes, 'JS heap bytes (-1 means the metric was not read)').toBeGreaterThan(0);
  expect(visit.heapBytes, 'JS heap bytes after a whole booking').toBeLessThanOrEqual(HEAP_MAX_BYTES);
  expect(visit.events, 'FlowStore events (-1 means the shell was not exposed)').toBeGreaterThan(0);
  expect(visit.events, 'FlowStore events after a whole booking').toBeLessThanOrEqual(FLOW_EVENTS_MAX);
});

test('PF-22 no shaped screen holds more elements than the screen budget', () => {
  const largest = Math.max(0, ...visit.nodes);
  writeResult({
    id: 'PF-22', title: 'Elements per shaped screen (hotel, large-simple)', budget: 'at most 300 DOM nodes per screen', unit: 'count', status: largest <= SCREEN_NODES_MAX && visit.nodes.length > 0 ? 'pass' : 'fail',
    n: visit.nodes.length, max: largest, p95: largest, budgetCount: SCREEN_NODES_MAX, throttle: 1,
    note: 'elements inside #ss-root counted when the DOM settles after each change; text nodes are not counted',
  });
  expect(visit.nodes.length, 'screens sampled').toBeGreaterThan(0);
  expect(largest, 'the most elements inside #ss-root on one screen').toBeLessThanOrEqual(SCREEN_NODES_MAX);
});
