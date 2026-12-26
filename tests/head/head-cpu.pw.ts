/**
 * PF-08 (performance.md section 9.2): the head loop for 60 s uses at most 30% of one core. Runs the BUILT chunk (the same one the
 * hotel loads on a second tap) on the tests/head fixture page with Chromium's fake camera, the real MediaPipe model and the real loop.
 * Run: npx playwright test -c tests/head/playwright.config.ts head-cpu
 *
 * What is measured: the renderer's main-thread task time (CDP Performance.getMetrics, TaskDuration) over wall time, from just after
 * `start()` to 60 s later. The loop runs on the main thread (requestVideoFrameCallback), so this is the loop's own cost plus whatever the
 * idle fixture page costs, which is an upper bound. NOT measured: GPU time, the browser and GPU processes, and the camera's own capture.
 * The fake camera's picture has no face, so the landmarker runs on every frame and finds none: that is the same inference cost as a
 * face, but not the pipeline work after it. Say so when quoting the figure; a real camera with a real face is a manual check.
 * VERIFY IN BROWSER: Performance.getMetrics names TaskDuration and Timestamp in seconds (Chromium DevTools protocol).
 *
 * The budget is a test constant (D-208, NEW-26): performance.md section 9.2 PF-08. It lives in tests/perf/support/budgets.ts (CPU_MAX_SHARE, with its doc line). The loop drops to 15 fps by itself above its own budget
 * (src/input/head/fps-governor.ts); this spec runs the loop as the chunk builds it, so it measures whatever the page has wired.
 */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { CPU_MAX_SHARE } from '../perf/support/budgets';
import { writeResult } from '../perf/support/results';
import { gatesTiming, recordUngated } from './timing-gate';

const RUN_MS = 60_000; // performance.md 9.2 PF-08: "Head loop 60 s"
const SETTLE_MS = 3_000; // the model is warm and the camera has started before the clock starts

const root = (info: { project: { testDir: string } }): string => `${info.project.testDir}/../..`;

test('PF-08 the head loop for 60 s uses at most 30% of one core', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Chromium only: the fake camera and the CDP metrics are Chromium');
  test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), 'the head chunk is not built (run head.pw.ts first, or install @mediapipe/tasks-vision 1.5.0)');
  test.skip(!existsSync(`${root(info)}/models/head/face_landmarker.task`), 'models/head is empty: run `node tools/fetch-models.mjs` once');
  test.setTimeout(RUN_MS + 120_000);

  await page.goto('/index.html');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async (): Promise<{ task: number; wall: number }> => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const get = (name: string): number => metrics.find((m) => m.name === name)?.value ?? Number.NaN;
    return { task: get('TaskDuration'), wall: get('Timestamp') };
  };

  await page.evaluate(() => window.ssHead.loadHead(true));
  expect(await page.evaluate(() => window.ssHead.startHead())).toEqual({ ok: true });
  await page.waitForTimeout(SETTLE_MS);

  const from = await read();
  await page.waitForTimeout(RUN_MS);
  const to = await read();
  const statuses = (await page.evaluate(() => window.ssHead.report())).statuses;
  await page.evaluate(() => window.ssHead.stopHead());

  const share = (to.task - from.task) / (to.wall - from.wall);
  expect(Number.isFinite(share), 'the metrics came back without TaskDuration or Timestamp').toBe(true);
  const percent = Math.round(share * 1000) / 10;
  const pass = share <= CPU_MAX_SHARE;
  writeResult({
    id: 'PF-08', title: 'Head loop, 60 s', budget: 'head loop <= 30% of one core', unit: 'count', budgetCount: CPU_MAX_SHARE * 100, status: pass ? 'pass' : 'fail', n: 1, p95: percent, max: percent,
    note: 'p95 and max are percent of one core: renderer main-thread task time over wall time (CDP TaskDuration), Chromium fake camera with no face, real MediaPipe model; an upper bound for the loop alone, not GPU or other processes',
    statuses: [...new Set(statuses)].join(','), gated: gatesTiming(),
  });
  info.annotations.push({ type: 'main-thread CPU, percent of one core', description: String(percent) });
  const said = `the head loop used ${percent}% of one core over ${RUN_MS / 1000} s`;
  if (gatesTiming()) expect(share, said).toBeLessThanOrEqual(CPU_MAX_SHARE);
  else recordUngated(info, 'PF-08', pass, `${said} (budget ${CPU_MAX_SHARE * 100}%)`); // a shared runner: recorded, judged by the release run (timing-gate.ts)
});
