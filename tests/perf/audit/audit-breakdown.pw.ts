/**
 * PF-17 (coordinator batch 2026-12-22, T-475): where the sandbox audit's time goes, per engine, idle and under load, and what each
 * proposed fix would save. The hotel's whole booking is driven in Chromium, Firefox and WebKit; the sandbox port the hotel builds is wrapped
 * (page-probe.ts) to time frame creation, the engine bundle in the frame, the screen's own setup, axe's load and axe's run.
 * "Loaded": as many busy node processes as the machine has CPUs, started before the page and killed after. "Idle" means nothing of ours is
 * added; every result carries hostBusyPercent (tests/perf/support/results.ts), because other work on the machine is not ours to stop.
 */
import { expect, test } from '@playwright/test';
import type { Browser, TestInfo } from '@playwright/test';
import { AUDIT_BUDGET_MS, AUDIT_TIMEOUT_MS } from '../../../packages/core/src/config/thresholds';
import { AXE_TAGS } from '../../../packages/core/src/audit/axe-runner';
import { driveTo, h1Of } from '../../fault/support/hotel-flow';
import { burn } from '../support/load';
import { liftAuditTimeout } from '../support/lift-timeout';
import { percentile, round1, writeResult } from '../support/results';
import { pageProbe } from './page-probe';
import type { Row, Variant } from './page-probe';

const VARIANTS: readonly Variant[] = ['baseline', 'shipped', 'reuse', 'reuse+results', 'reuse+fragment', 'baseline+no-timeout', 'shipped+no-timeout', 'reuse+no-timeout'];
const CONDITIONS = ['idle', 'loaded'] as const;
/** The line in sites/hotel/js/shaped-start.js the probe hooks in front of (same technique as tests/perf/support/page.ts timeAudits). */
const HOOK_ANCHOR = 'const facts = sandbox.facts.bind(sandbox);';
/** The hotel's warm-up call (NEW-12). Every variant except `shipped` runs without it, so `baseline` stays the frame-per-audit product it priced. */
const WARM_CALL = /^ *void sandbox\.warm\?\.\(.*\n/mu;

async function run(browser: Browser, baseURL: string, variant: Variant): Promise<{ rows: Row[]; reachedResult: boolean; problems: string[] }> {
  const problems: string[] = [];
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.addInitScript(pageProbe, { variant, tags: [...AXE_TAGS] });
  await page.route('**/js/shaped-start.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(HOOK_ANCHOR)) {
      problems.push('sites/hotel/js/shaped-start.js no longer holds the line the audit probe hooks in front of');
      return route.fulfill({ response, body: source });
    }
    const hooked = source.replace(HOOK_ANCHOR, `globalThis.__ssWrapSandbox?.(sandbox);\n  ${HOOK_ANCHOR}`);
    return route.fulfill({ response, body: variant.startsWith('shipped') ? hooked : hooked.replace(WARM_CALL, '') });
  });
  if (variant.endsWith('+no-timeout')) await liftAuditTimeout(page, problems);
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="large-simple"]').click();
  const reachedResult = await expect(h1Of(page)).toBeVisible().then(() => driveTo(page, 'result')).then(() => true, () => false);
  const rows = await page.evaluate(() => (window as unknown as { __ssRows?: Row[] }).__ssRows ?? []).catch(() => []);
  await context.close();
  return { rows, reachedResult, problems };
}

const KEYS = ['frameCssMs', 'iframeMs', 'cssMs', 'catalogFetchMs', 'catalogExecMs', 'openMs', 'populateMs', 'axeLoadMs', 'axeRunMs', 'axeMs', 'totalMs'] as const;
const stat = (rows: readonly Row[], key: (typeof KEYS)[number]): { n: number; p50: number; p95: number; max: number } | null => {
  const values = rows.map((r) => r[key]).filter((v): v is number => typeof v === 'number');
  return values.length === 0 ? null : { n: values.length, p50: round1(percentile(values, 0.5)), p95: round1(percentile(values, 0.95)), max: round1(Math.max(...values)) };
};

/** What the baseline said about the same screens, to check a variant gives the same verdicts. */
const baseline = new Map<string, string[]>();

for (const condition of CONDITIONS) {
  for (const variant of VARIANTS) {
    test(`PF-17 ${variant}, ${condition}: where the audit's time goes`, async ({ browser, baseURL }, info: TestInfo) => {
      const load = condition === 'loaded' ? burn() : null;
      const { rows, reachedResult, problems } = await run(browser, baseURL ?? '', variant).finally(() => load?.stop());
      const engine = info.project.name;
      const finished = rows.filter((r) => r.done);
      const slow = rows.filter((r) => !r.done || (r.openMs ?? 0) >= AUDIT_TIMEOUT_MS || (r.axeMs ?? 0) >= AUDIT_TIMEOUT_MS).length;
      const verdicts = finished.map((r) => r.verdict ?? '');
      const key = `${engine}/${condition}`;
      if (variant.startsWith('baseline') && finished.length > 0) baseline.set(key, verdicts);
      const reference = baseline.get(key) ?? [];
      const compared = Math.min(reference.length, verdicts.length);
      const same = verdicts.slice(0, compared).filter((v, i) => v === reference[i]).length;
      const total = stat(finished, 'totalMs');
      writeResult({
        id: `PF-17-${engine}-${variant}-${condition}`.toUpperCase(), title: `Sandbox audit, where the time goes (${engine}, ${variant}, ${condition})`,
        budget: 'whole audit per screen <= AUDIT_BUDGET_MS at p95; no phase reaches AUDIT_TIMEOUT_MS', budgetMs: AUDIT_BUDGET_MS, unit: 'ms',
        status: reachedResult && slow === 0 && total !== null && total.p95 <= AUDIT_BUDGET_MS ? 'pass' : 'fail',
        engine, throttle: 1, variant, condition, n: finished.length, ...(total === null ? {} : { p95: total.p95, max: total.max }),
        audits: rows.length, auditsAtOrOverTimeout: slow, timeoutMs: AUDIT_TIMEOUT_MS, reachedResult,
        phases: Object.fromEntries(KEYS.map((k) => [k, stat(finished, k)])),
        coldTotalMs: round1(finished[0]?.totalMs ?? Number.NaN), warmTotalP50Ms: finished.length > 1 ? round1(percentile(finished.slice(1).map((r) => r.totalMs ?? 0), 0.5)) : null,
        sameVerdictAsBaseline: variant.startsWith('baseline') ? null : { same, of: compared },
        rulesPassedMin: finished.length > 0 ? Math.min(...finished.map((r) => r.passes ?? 0)) : null,
        note: 'whole audit = open to the end of axe: frame, styles, bundle in the frame, mount, axe load, axe run; baseline is the product as it is; the other variants change one thing each (page-probe.ts)',
        ...(problems.length > 0 ? { problems } : {}),
      });
      expect(problems).toEqual([]);
    });
  }
}
