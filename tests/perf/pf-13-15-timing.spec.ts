/**
 * PF-13, PF-14, PF-15 (performance.md §9.1 long tasks; architecture §19 worked example; flow §9 timing diagram). Four whole
 * bookings, serial, each in a fresh context: large-simple at 4x and at 1x CPU (PF-13, PF-14), one-step at 4x and at 1x (PF-15).
 *   PF-13  no task above LONG_TASK_MAX_MS after the first shaped screen is up, at 4x throttle
 *   PF-14  the worked example "a tap asks for no model, no network": requests started between each tap and its focused h1, and
 *          the tap-to-screen times beside the document's "about 20 ms". Judged on the requests; the time budget is PF-02's
 *   PF-15  the one-step timing diagram "0.4 s first shaped screen, zero model calls": the numbers of a real run, not the diagram's
 *          (its 92.4 s counts a person typing; here a robot types, so only the shaped screens' own cost is comparable)
 */
import { expect, test } from '@playwright/test';
import { LONG_TASK_MAX_MS } from '../../packages/core/src/config/thresholds';
import { runBooking } from './support/booking';
import type { Booking } from './support/booking';
import { percentile, round1, writeResult } from './support/results';

const done: Partial<Record<string, Booking>> = {};
const name = (mode: string, rate: number): string => `${mode}@${rate}x`;
const get = (mode: string, rate: number): Booking => {
  const b = done[name(mode, rate)];
  if (b === undefined) throw new Error(`no booking ${name(mode, rate)}`);
  return b;
};

test.beforeAll(async ({ browser, baseURL }) => {
  for (const [mode, rate] of [['large-simple', 4], ['large-simple', 1], ['one-step', 4], ['one-step', 1]] as const) {
    done[name(mode, rate)] = await runBooking(browser, baseURL ?? '', mode, rate);
  }
});

const times = (b: Booking): number[] => b.changes.map((c) => c.ms);
const stats = (values: readonly number[]): { n: number; p50: number; p95: number; max: number } =>
  ({ n: values.length, p50: round1(percentile(values, 0.5)), p95: round1(percentile(values, 0.95)), max: round1(Math.max(...values)) });

test('PF-13 no long task above the budget while shaped screens change (4x throttle)', () => {
  const b = get('large-simple', 4);
  // From the first shaped screen on: the page's own load is not "during taps".
  const taps = b.longTasks.filter((t) => t.start >= (b.changes[0]?.at ?? 0) - (b.changes[0]?.ms ?? 0));
  const over = taps.filter((t) => t.ms > LONG_TASK_MAX_MS);
  writeResult({
    id: 'PF-13', title: 'Long tasks during the booking (hotel, large-simple, 4x)', budget: 'no task above LONG_TASK_MAX_MS',
    budgetMs: LONG_TASK_MAX_MS, unit: 'ms', status: over.length === 0 ? 'pass' : 'fail', n: taps.length, max: round1(Math.max(0, ...taps.map((t) => t.ms))),
    tasksOver: over.length, longTaskMs: taps.map((t) => round1(t.ms)), reachedResult: b.reachedResult,
    note: 'tasks of 50 ms or more (Chromium longtask entries) from the tap on the mode button to the result; the live audit of each screen runs in the same process',
  });
  expect(b.reachedResult, 'the booking reached its result').toBe(true);
  expect(over.map((t) => round1(t.ms)), `tasks over ${LONG_TASK_MAX_MS} ms`).toEqual([]);
});

test('PF-14 a tap asks for no model and no network, and how long its screen takes', () => {
  const rows = ([4, 1] as const).map((rate) => {
    const b = get('large-simple', rate);
    const withRequests = b.changes.filter((c) => c.paths.length > 0);
    return { rate, b, withRequests, ...stats(times(b)), paths: [...new Set(b.changes.flatMap((c) => c.paths))] };
  });
  const [slow, fast] = rows;
  if (slow === undefined || fast === undefined) throw new Error('PF-14 needs both bookings');
  const modelCalls = slow.b.modelCalls + fast.b.modelCalls;
  const asked = slow.withRequests.length + fast.withRequests.length;
  writeResult({
    id: 'PF-14', title: 'Worked example: tap to next screen, requests asked for in between (hotel, large-simple)',
    budget: 'architecture §19 says "no model; no network; no runtime call" and about 20 ms; time judged in PF-02', unit: 'count',
    status: modelCalls === 0 && asked === 0 ? 'pass' : 'fail', n: slow.n + fast.n, modelCalls, changesWithRequests: asked,
    requestPaths: slow.paths, throttled4x: { ...stats(times(slow.b)) }, unthrottled: { ...stats(times(fast.b)) },
    documentedMs: 20, note: 'times in ms; the hotel ships no signed audit records, so every change includes the live audit; "no runtime call" is not counted (no seam counter)',
  });
  expect(modelCalls, 'model calls').toBe(0);
  expect(asked, 'changes that started a request').toBe(0);
});

test('PF-15 one-step booking: first screen, each screen, total, model calls', () => {
  const rows = ([4, 1] as const).map((rate) => {
    const b = get('one-step', rate);
    return { rate, b, ...stats(times(b)) };
  });
  const [slow, fast] = rows;
  if (slow === undefined || fast === undefined) throw new Error('PF-15 needs both bookings');
  const last = (r: typeof slow): number => r.b.changes.at(-1)?.at ?? Number.NaN;
  writeResult({
    id: 'PF-15', title: 'One-step booking timeline (hotel, whole booking driven to the result)', budget: 'flow §9: zero model calls; first screen about 0.4 s',
    unit: 'ms', status: slow.b.modelCalls + fast.b.modelCalls === 0 && slow.b.reachedResult && fast.b.reachedResult ? 'pass' : 'fail',
    n: slow.n + fast.n, modelCalls: slow.b.modelCalls + fast.b.modelCalls,
    throttled4x: { firstScreenMs: round1(slow.b.firstScreenMs), changeMs: times(slow.b).map(round1), resultAtMs: round1(last(slow)), reachedResult: slow.b.reachedResult },
    unthrottled: { firstScreenMs: round1(fast.b.firstScreenMs), changeMs: times(fast.b).map(round1), resultAtMs: round1(last(fast)), reachedResult: fast.b.reachedResult },
    note: 'resultAtMs is the result screen focused, ms after page load, with a script typing and pressing: not comparable to the diagram\'s 92.4 s (a person)',
  });
  expect(slow.b.reachedResult && fast.b.reachedResult, 'both bookings reached their result').toBe(true);
  expect(slow.b.modelCalls + fast.b.modelCalls, 'model calls').toBe(0);
});
