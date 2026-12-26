/**
 * PF-05 and PF-06 (performance.md §9.2): the Concierge's first sentence.
 *   PF-05  mock model, 1 s latency, <= 2 s from Enter to the sentence on screen (the cost is the model's second plus ours)
 *   PF-06  the real proxy, tagged and manual: SPOKEN_FIRST_SENTENCE_MS at p95. Runs only with SS_PERF_REAL_PROXY=<origin of a
 *          running model proxy that allows this test's origin>; it asks real models, so it is never part of CI.
 * Timed from the test process (Enter pressed to the sentence visible), so Playwright's own round trips are inside the number.
 */
import { expect, test } from '@playwright/test';
import { SPOKEN_FIRST_SENTENCE_MS } from '../../packages/core/src/config/thresholds';
import { ask, MODEL_PATH, openAssistant, sse } from '../support/assistant';
import { RUNS, throttle } from './support/page';
import { p95, round1, writeResult } from './support/results';
import type { Page } from '@playwright/test';

/** performance.md §9.2 PF-05. thresholds.ts holds only the 4 s real-model budget, so the mock budget lives here with its source. */
const PF05_BUDGET_MS = 2_000;
const MOCK_LATENCY_MS = 1_000;
const SENTENCE = 'Check-in is from two in the afternoon.';

async function timedQuestions(page: Page, count: number): Promise<number[]> {
  const times: number[] = [];
  for (let i = 1; i <= count; i += 1) {
    const start = Date.now();
    await ask(page, `Question ${i}: what time is check-in?`);
    await expect(page.getByText(SENTENCE)).toHaveCount(i);
    times.push(Date.now() - start);
  }
  return times;
}

test('PF-05 a mocked model with 1 s latency: the first sentence is on screen within 2 s', async ({ page }) => {
  await throttle(page);
  await page.route(`**${MODEL_PATH}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, MOCK_LATENCY_MS));
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: `${SENTENCE} Rooms are cleaned daily.` }, 'stop') });
  });
  await openAssistant(page);
  const times = await timedQuestions(page, RUNS.questions);
  const result = p95(times);
  writeResult({
    id: 'PF-05', title: 'Concierge first sentence (mock model, 1 s latency)', budget: 'first sentence <= 2 s with a 1 s mock', budgetMs: PF05_BUDGET_MS, unit: 'ms',
    status: result <= PF05_BUDGET_MS ? 'pass' : 'fail', n: times.length, p95: round1(result), max: Math.max(...times), samples: times, mockLatencyMs: MOCK_LATENCY_MS,
  });
  expect(result, `p95 of ${times.length} first sentences, ms`).toBeLessThanOrEqual(PF05_BUDGET_MS);
});

test('PF-06 the real proxy (tagged, manual): the first sentence is on screen within the spoken budget', async ({ page }) => {
  const proxy = process.env['SS_PERF_REAL_PROXY'];
  test.skip(proxy === undefined || proxy === '', 'tagged manual run: set SS_PERF_REAL_PROXY=<proxy origin>; it asks real models and is not part of CI');
  await throttle(page);
  // VERIFY IN BROWSER: route.continue({ url }) may change the host of a request (same scheme), and the proxy answers CORS for this origin.
  await page.route(`**${MODEL_PATH}`, (route) => route.continue({ url: `${proxy}${MODEL_PATH}` }));
  await openAssistant(page);
  const times: number[] = [];
  for (let i = 1; i <= RUNS.questions; i += 1) {
    const before = await page.locator('body').innerText();
    const start = Date.now();
    await ask(page, 'In one short sentence, what is a hotel?');
    await expect.poll(async () => (await page.locator('body').innerText()).length, { timeout: SPOKEN_FIRST_SENTENCE_MS * 3 }).toBeGreaterThan(before.length + 40);
    times.push(Date.now() - start);
  }
  const result = p95(times);
  writeResult({
    id: 'PF-06', title: 'Concierge first sentence (real proxy, manual)', budget: 'first sentence <= SPOKEN_FIRST_SENTENCE_MS at p95', budgetMs: SPOKEN_FIRST_SENTENCE_MS, unit: 'ms',
    status: result <= SPOKEN_FIRST_SENTENCE_MS ? 'pass' : 'fail', n: times.length, p95: round1(result), max: Math.max(...times), samples: times,
    note: 'the sentence is detected as new text on the page, not by its words',
  });
  expect(result).toBeLessThanOrEqual(SPOKEN_FIRST_SENTENCE_MS);
});
