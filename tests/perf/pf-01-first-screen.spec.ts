/**
 * PF-01 (performance.md §9.2): the first shaped screen. Budget: FIRST_SCREEN_BUDGET_MS at p95, 4x CPU throttle.
 *
 * The hotel keeps no stored profile yet (profile persistence is not built), so the visit that "has a profile" is the one
 * that chooses a mode on the home page. The timed span is the tap on the mode button to the first shaped screen's h1
 * taking focus: the engine, its data files and the first audit are all inside it. The span from DOMContentLoaded is
 * recorded too (`dclToFirstScreenMs`) but not judged: it contains the time the test takes to click.
 * N fresh contexts, so every load is a cold one.
 */
import { expect, test } from '@playwright/test';
import { FIRST_SCREEN_BUDGET_MS } from '../../packages/core/src/config/thresholds';
import { installProbe, readProbe, RUNS, SHOWN_TIMEOUT_MS, throttle } from './support/page';
import { p95, round1, writeResult } from './support/results';

test('PF-01 the first shaped screen is up within the budget (p95 over fresh loads, 4x throttle)', async ({ browser, baseURL }) => {
  const taps: number[] = [];
  const fromDcl: number[] = [];
  const product: number[] = [];
  let fellBack = 0;
  for (let run = 0; run < RUNS.loads; run += 1) {
    const context = await browser.newContext({ baseURL: baseURL ?? '' });
    const page = await context.newPage();
    await throttle(page);
    await installProbe(page);
    await page.goto('index.html', { waitUntil: 'networkidle' });
    await page.locator('[data-shaped-mode="large-simple"]').click();
    // A load whose first screen never comes (the engine failed open to the original page) is a result, not a crash: count it and go on.
    const shown = await page.locator('#ss-root').getByRole('heading', { level: 1 }).waitFor({ state: 'visible', timeout: SHOWN_TIMEOUT_MS }).then(() => true, () => false);
    if (!shown) {
      fellBack += 1;
      await context.close();
      continue;
    }
    const probe = await readProbe(page);
    const first = probe.changes[0];
    if (first === undefined) throw new Error('PF-01: the probe saw no focus on a shaped h1 (is #ss-root still the surface?)');
    taps.push(first.ms);
    fromDcl.push(first.at - probe.domContentLoaded);
    product.push(...probe.productMeasures);
    await context.close();
  }
  const result = taps.length > 0 ? p95(taps) : Number.POSITIVE_INFINITY;
  writeResult({
    id: 'PF-01', title: 'First shaped screen (hotel, large-simple, mode chosen)', budget: 'first screen <= FIRST_SCREEN_BUDGET_MS at p95',
    budgetMs: FIRST_SCREEN_BUDGET_MS, unit: 'ms', status: result <= FIRST_SCREEN_BUDGET_MS && fellBack === 0 ? 'pass' : 'fail', n: taps.length, p95: round1(result), max: round1(Math.max(0, ...taps)),
    samples: taps.map(round1), dclToFirstScreenP95Ms: taps.length > 0 ? round1(p95(fromDcl)) : null, productMeasures: product, loads: RUNS.loads, fellBackToOriginal: fellBack,
    note: 'the hotel has no stored profile: timed from the tap on the mode button, not from a profile read',
  });
  expect(fellBack, `of ${RUNS.loads} loads, ones that showed the original page instead of a shaped screen`).toBe(0);
  expect(result, `p95 of ${taps.length} first screens, ms`).toBeLessThanOrEqual(FIRST_SCREEN_BUDGET_MS);
});
