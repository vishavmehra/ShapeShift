/**
 * PF-18 (coordinator batch 2026-12-22, T-475): what the choice of axe rules costs. On the hotel's review screen (the largest), axe is loaded into
 * the page and run on it repeatedly with four option sets, interleaved so drift hits all of them alike; the first round is dropped (JIT warm-up).
 *   full         the six tags in AXE_TAGS_CI (what CI and test scans run; the sandbox ran these before NEW-11), the whole document
 *   results      the same rules, axe told to build only violations and incomplete (`resultTypes`)
 *   fragment     the same rules, on the screen's own root only (performance.md §4.2 "Restrict axe to the rendered fragment")
 *   no-best      the five WCAG tags, without `best-practice`: AXE_TAGS, what the sandbox runs since NEW-11 (performance.md §4.2)
 * Each reports the median run time and how many rules ran (violations + incomplete + passes + inapplicable), so a saving is read next to what
 * is lost. No budget: this prices a choice, so its status is "info". The audit's own timeout is lifted for the walk to the review screen
 * (support/lift-timeout.ts), because a slow engine would otherwise never get there.
 */
import { expect, test } from '@playwright/test';
import type { TestInfo } from '@playwright/test';
import { AXE_TAGS_CI } from '../../../packages/core/src/audit/axe-runner';
import { driveTo } from '../../fault/support/hotel-flow';
import { liftAuditTimeout } from '../support/lift-timeout';
import { burn } from '../support/load';
import { percentile, round1, writeResult } from '../support/results';

const ROUNDS = 9; // a test choice: the first is dropped, eight remain
const CONDITIONS = ['idle', 'loaded'] as const;

interface Counts { violations: number; incomplete: number; passes: number; inapplicable: number }

for (const condition of CONDITIONS) {
  test(`PF-18 axe rule sets on the review screen, ${condition}`, async ({ browser, baseURL }, info: TestInfo) => {
    const load = condition === 'loaded' ? burn() : null;
    try {
      const context = await browser.newContext({ baseURL: baseURL ?? '' });
      const page = await context.newPage();
      const problems: string[] = [];
      await liftAuditTimeout(page, problems); // the point is axe's cost on the review screen, so a slow engine must still get there
      await page.goto('index.html', { waitUntil: 'networkidle' });
      await page.locator('[data-shaped-mode="large-simple"]').click();
      await driveTo(page, 'book'); // the review screen, last page, nothing booked
      await page.addScriptTag({ url: '/shapeshift/audit-axe.js' });
      const out = await page.evaluate(async ({ tags, rounds }) => {
        interface Result { violations: unknown[]; incomplete: unknown[]; passes: unknown[]; inapplicable: unknown[] }
        const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<Result> } }).axe;
        const screen = document.querySelector('[data-ss-screen]');
        if (screen === null) throw new Error('no shaped screen on the page');
        const runOnly = { type: 'tag', values: tags };
        const sets: Record<string, { context: unknown; options: unknown }> = {
          full: { context: document, options: { runOnly } },
          results: { context: document, options: { runOnly, resultTypes: ['violations', 'incomplete'] } },
          fragment: { context: { include: [screen] }, options: { runOnly } },
          'no-best': { context: document, options: { runOnly: { type: 'tag', values: tags.filter((t) => t !== 'best-practice') } } },
        };
        const times: Record<string, number[]> = {};
        const counts: Record<string, { violations: number; incomplete: number; passes: number; inapplicable: number }> = {};
        for (let round = 0; round < rounds; round += 1) {
          for (const [name, set] of Object.entries(sets)) {
            const started = performance.now();
            const result = await axe.run(set.context, set.options);
            const took = performance.now() - started;
            if (round > 0) (times[name] ??= []).push(took);
            else counts[name] = { violations: result.violations.length, incomplete: result.incomplete.length, passes: result.passes.length, inapplicable: result.inapplicable.length };
          }
        }
        return { times, counts };
      }, { tags: [...AXE_TAGS_CI], rounds: ROUNDS });
      await context.close();
      const sets = Object.keys(out.times);
      const stats = Object.fromEntries(sets.map((name) => {
        const times = out.times[name] ?? [];
        const counts: Counts | undefined = out.counts[name];
        return [name, { medianMs: round1(percentile(times, 0.5)), p95Ms: round1(percentile(times, 0.95)), n: times.length, rulesRun: counts === undefined ? null : counts.violations + counts.incomplete + counts.passes + counts.inapplicable, ...counts }];
      }));
      writeResult({
        id: `PF-18-${info.project.name}-${condition}`.toUpperCase(), title: `Axe run time by rule set (${info.project.name}, ${condition}, hotel review screen)`,
        budget: 'none: prices the choice of rules', unit: 'ms', status: 'info', engine: info.project.name, throttle: 1, condition, n: ROUNDS - 1, sets: stats,
        note: 'axe run directly on the page, not in the sandbox frame; median and p95 of eight interleaved runs per set; rulesRun counts every rule axe reported on',
      });
      expect(problems).toEqual([]);
      expect(sets.sort()).toEqual(['fragment', 'full', 'no-best', 'results']);
    } finally {
      load?.stop();
    }
  });
}
