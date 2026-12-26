/**
 * PF-20: where the first shaped screen's time goes (the span PF-01 judges: the tap on the mode button to the first h1 taking focus), at 4x CPU
 * throttle. No budget: it names the part of PF-01's number that each step of `startShaped` holds, and how much of the span the browser's main
 * thread spent in tasks of 50 ms or more. Marks are added to the served copy of the start file (support/phases.ts); numbers only.
 */
import { expect, test } from '@playwright/test';
import { installProbe, readProbe, SHOWN_TIMEOUT_MS, throttle } from './support/page';
import { markPhases, readPhases } from './support/phases';
import { percentile, round1, writeResult } from './support/results';

/** Fresh loads timed: a test choice (the breakdown is read as a median, PF-01 judges the p95 over twenty). */
const LOADS = 5;

test('PF-20 where the first screen\'s time goes (median over fresh loads, 4x throttle)', async ({ browser, baseURL }) => {
  const perPhase = new Map<string, number[]>();
  const spans: Record<string, number[]> = { firstScreenMs: [], longTaskMs: [], axeRunMs: [], showMs: [] };
  let problems: string[] = [];
  const add = (name: string, value: number): void => void perPhase.set(name, [...(perPhase.get(name) ?? []), value]);
  for (let run = 0; run < LOADS; run += 1) {
    const context = await browser.newContext({ baseURL: baseURL ?? '' });
    const page = await context.newPage();
    await throttle(page);
    await installProbe(page);
    problems = (await markPhases(page)).problems;
    await page.goto('index.html', { waitUntil: 'networkidle' });
    await page.locator('[data-shaped-mode="large-simple"]').click();
    const shown = await page.locator('#ss-root').getByRole('heading', { level: 1 }).waitFor({ state: 'visible', timeout: SHOWN_TIMEOUT_MS }).then(() => true, () => false);
    const probe = await readProbe(page);
    const first = probe.changes[0];
    if (shown && first !== undefined) {
      const tap = first.at - first.ms;
      const marks = await readPhases(page);
      for (const [name, at] of Object.entries(marks)) add(name, at - tap);
      spans['firstScreenMs']?.push(first.ms);
      spans['longTaskMs']?.push(probe.longTasks.filter((t) => t.start >= tap && t.start <= first.at).reduce((sum, t) => sum + t.ms, 0));
      const axe = (marks['pf:axeEnd'] ?? Number.NaN) - (marks['pf:axeStart'] ?? Number.NaN);
      const show = (marks['pf:showEnd'] ?? Number.NaN) - (marks['pf:showStart'] ?? Number.NaN);
      if (Number.isFinite(axe)) spans['axeRunMs']?.push(axe);
      if (Number.isFinite(show)) spans['showMs']?.push(show);
    }
    await context.close();
  }
  const median = (values: readonly number[]): number | null => (values.length > 0 ? round1(percentile(values, 0.5)) : null);
  const phases = Object.fromEntries([...perPhase].map(([name, values]) => [name, median(values)]).sort((a, b) => (a[1] as number) - (b[1] as number)));
  writeResult({
    id: 'PF-20', title: 'Where the first shaped screen\'s time goes (hotel, large-simple, median)', budget: 'no budget: it splits PF-01', unit: 'ms', status: 'info', n: spans['firstScreenMs']?.length ?? 0,
    phasesMedianMs: phases, firstScreenMedianMs: median(spans['firstScreenMs'] ?? []), mainThreadLongTasksMedianMs: median(spans['longTaskMs'] ?? []),
    firstAxeRunMedianMs: median(spans['axeRunMs'] ?? []), firstShowMedianMs: median(spans['showMs'] ?? []), loads: LOADS, seamProblems: problems,
    note: 'phase values are ms after the tap, the median of the loads that reached a shaped screen; pf:warmStart/warmEnd bracket the audit frame\'s build, pf:auditHasFrame is when the first audit got it',
  });
  expect(problems, 'every seam of the start file was found').toEqual([]);
  expect(spans['firstScreenMs']?.length ?? 0, `of ${LOADS} loads, ones that showed a shaped screen`).toBeGreaterThan(0);
});
