/**
 * PF-07, PF-08, PF-09, PF-10 (performance.md §9.2).
 *   PF-07  a visitor who has not chosen a mode: the page loads no SHAPESHIFT code, so the main-thread cost from the core is nil.
 *          Judged on the requests: neither the engine nor the audit bundle may be fetched before a mode is chosen. (If the
 *          page ever loads the core at once, this fails and the 10 ms cost has to be measured instead of assumed.)
 *   PF-08  head loop, 60 s, <= 30% of one core: measured by tests/head/head-cpu.pw.ts (head fixture page, npx playwright test -c tests/head/playwright.config.ts head-cpu); here only a check that it exists
 *   PF-09  voice, 3 s utterance <= 1 s: measured by tests/voice/voice-latency.pw.ts (needs models/voice); here only a check that it exists
 *   PF-10  the engine bundle <= CORE_GZIP_KB, gzip level 9, the file a visitor receives
 */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { CORE_GZIP_KB } from '../../packages/core/src/config/thresholds';
import { throttle } from './support/page';
import { writeResult } from './support/results';

const CORE_FILES = /\/shapeshift\/(shapeshift\.js|audit-axe\.js|shapeshift\.css)$/;

test('PF-07 a visit with no mode chosen loads no SHAPESHIFT code', async ({ page }) => {
  await throttle(page);
  const fetched: string[] = [];
  page.on('request', (r) => { if (CORE_FILES.test(new URL(r.url()).pathname)) fetched.push(new URL(r.url()).pathname); });
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1_000); // a late, idle-time load would arrive in this time
  writeResult({
    id: 'PF-07', title: 'Visitor with no profile: load overhead from the core', budget: 'core main-thread cost on load <= 10 ms', budgetMs: 10, unit: 'ms',
    status: fetched.length === 0 ? 'pass' : 'fail', n: 1, p95: fetched.length === 0 ? 0 : -1, max: fetched.length === 0 ? 0 : -1, coreRequestsBeforeOptIn: fetched.length,
    note: 'judged on requests: no core file fetched means no core code ran; the 10 ms is not measured directly',
  });
  expect(fetched, 'SHAPESHIFT files fetched before a mode was chosen').toEqual([]);
});

/** PF-08 and PF-09 have their own specs in other folders (they need the head and voice fixture pages, and the perf config serves only the hotel). This keeps them from being forgotten. */
for (const [id, file, budget] of [['PF-08', 'head/head-cpu.pw.ts', 'CPU_MAX_SHARE'], ['PF-09', 'voice/voice-latency.pw.ts', 'TRANSCRIPT_MAX_MS']] as const) {
  test(`${id} is measured by tests/${file}, which reads ${budget} from support/budgets.ts`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    expect(source, `${file} writes the ${id} result`).toContain(`id: '${id}'`);
    expect(source, `${file} imports ${budget}`).toMatch(new RegExp(`import[^;]*\\b${budget}\\b[^;]*perf/support/budgets`));
  });
}

/**
 * PF-10 binds the PRODUCTION bundle: it is the file a visitor receives (performance.md §1, §9.2 PF-10: "core 119.2 KB gzip, production build"; NEW-40: a local build, which
 * carries the fault code and, with SS_DEBUG, the panel, is held to the budget by nothing). The build records what it is in sites/hotel/shapeshift/build-info.json
 * (tools/lib/build-env.mjs). On a local build the size is recorded as information and the budget is not judged; judge it after `SS_ENV=production npm run sites:build`.
 */
const productionBuild = (dir: URL): boolean => {
  try {
    const info = JSON.parse(readFileSync(new URL('build-info.json', dir), 'utf8')) as { env?: string; allowFaults?: boolean; debug?: boolean };
    return info.env === 'production' && info.allowFaults === false && info.debug === false;
  } catch {
    return false; // no record: the build's environment is unknown, so it is not judged as production
  }
};

test('PF-10 the engine bundle is within the gzip budget', () => {
  const dir = new URL('../../sites/hotel/shapeshift/', import.meta.url);
  const sizes = Object.fromEntries(['shapeshift.js', 'shapeshift.css'].map((name) => [name, gzipSync(readFileSync(new URL(name, dir)), { level: 9 }).length]));
  const js = sizes['shapeshift.js'] as number;
  const budget = CORE_GZIP_KB * 1024; // tools/build-core.mjs counts KB as 1024 bytes
  if (!productionBuild(dir)) {
    writeResult({
      id: 'PF-10', title: 'Engine bundle size, gzip', budget: 'shapeshift.js <= CORE_GZIP_KB (1024-byte KB, as tools/build-core.mjs counts), production build', unit: 'bytes',
      status: 'not-run', n: 1, p95: js, max: js, budgetBytes: budget, sizes,
      note: 'a LOCAL build (faults on): the budget binds the production bundle (NEW-40, performance.md 9.2 PF-10), so this size is information only; rebuild with SS_ENV=production npm run sites:build and run this again',
    });
    test.skip(true, 'the bundle in sites/hotel/shapeshift is a local build: PF-10 judges the production bundle (NEW-40; performance.md 9.2 PF-10)');
  }
  writeResult({
    id: 'PF-10', title: 'Engine bundle size, gzip', budget: 'shapeshift.js <= CORE_GZIP_KB (1024-byte KB, as tools/build-core.mjs counts), production build', unit: 'bytes',
    status: js <= budget ? 'pass' : 'fail', n: 1, p95: js, max: js, budgetBytes: budget, sizes,
  });
  expect(js, 'gzip bytes of shapeshift.js').toBeLessThanOrEqual(budget);
});
