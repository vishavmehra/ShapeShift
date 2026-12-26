/**
 * The head loop's browser proofs for T-501 and T-509 (performance.md 6.2 and 9.2 PF-08), beside head-cpu.pw.ts (its 60 s CPU share). Runs the
 * BUILT chunk on the tests/head fixture page with Chromium's fake camera, the real model and the real loop. Run:
 *   npx playwright test -c tests/head/playwright.config.ts head-pace
 *
 *   PF-08 (frame)  one tracked frame costs at most one frame of the target rate (floor of 1000 ms over HEAD_FPS_TARGET: 33 ms). Timed around every
 *                  video frame callback of the loop (the landmarker, the pipeline and the paint all run inside it, synchronously), p95 of a
 *                  few seconds after the model is warm.
 *   input size     the camera is asked for HEAD_VIDEO_WIDTH by HEAD_VIDEO_HEIGHT (320 by 240) and the track says it got them.
 *   hidden tab     a hidden tab pauses the loop: the camera is released and no frame is processed; back in view the camera is opened again and
 *                  frames are processed again.
 * The 30 fps gate and the drop to 15 fps above the CPU budget are the loop's own logic, proven by unit and property tests
 * (test/input/head/loop.test.ts, fps-governor.test.ts, loop-pace.test.ts); a fake camera runs at 30 fps, so a 60 fps source is not made here.
 * The fake camera's picture has no face: the landmarker runs on every frame and finds none (the same inference cost, not the work after it).
 * VERIFY IN BROWSER: requestVideoFrameCallback can be wrapped on HTMLVideoElement.prototype before the chunk makes its video element, and the loop's
 * callback does its whole frame synchronously (loop.ts tick). VERIFY IN BROWSER: the fake device honours an ideal size of 320 by 240.
 */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { HEAD_FPS_TARGET, HEAD_VIDEO_HEIGHT, HEAD_VIDEO_WIDTH } from '../../packages/core/src/config/thresholds';
import { p95, round1, writeResult } from '../perf/support/results';
import { gatesTiming, recordUngated } from './timing-gate';

const SETTLE_MS = 3_000; // the model is warm and the camera has started before the frames are counted
const SAMPLE_MS = 6_000; // about 180 frames at the fake camera's rate
const QUIET_MS = 1_500; // long enough for dozens of frames if the loop were still running
const FRAMES_MIN = 30;
const SLOW_HOST_MS = 60_000; // how long a poll for frames may wait: the count is the bar, the wait is only as long as the host needs to reach it
const FRAME_BUDGET_MS = Math.floor(1000 / HEAD_FPS_TARGET); // one frame at the target rate

interface Pace {
  frames: { at: number; ms: number }[];
  settings: { width: number; height: number }[];
}
declare global {
  interface Window {
    __ssHeadPace: Pace;
  }
}

const root = (info: { project: { testDir: string } }): string => `${info.project.testDir}/../..`;

test.beforeEach(({ browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Chromium only: the fake camera is a Chromium switch');
  test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), 'the head chunk is not built (run head.pw.ts first, or install @mediapipe/tasks-vision 1.5.0)');
  test.skip(!existsSync(`${root(info)}/models/head/face_landmarker.task`), 'models/head is empty: run `node tools/fetch-models.mjs` once');
});

/** Before the page's own scripts: time every video frame callback, and note the size each camera track reports. Numbers only. */
async function watchPace(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pace: Pace = { frames: [], settings: [] };
    window.__ssHeadPace = pace;
    const original = HTMLVideoElement.prototype.requestVideoFrameCallback;
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (this: HTMLVideoElement, callback: VideoFrameRequestCallback): number {
      return original.call(this, (now, metadata) => {
        const began = performance.now();
        try {
          callback(now, metadata);
        } finally {
          pace.frames.push({ at: began, ms: performance.now() - began });
        }
      });
    };
    const devices = navigator.mediaDevices;
    const ask = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints) => {
      const stream = await ask(constraints);
      for (const track of stream.getVideoTracks()) {
        const settings = track.getSettings();
        pace.settings.push({ width: settings.width ?? 0, height: settings.height ?? 0 });
      }
      return stream;
    };
  });
}

async function startHead(page: Page): Promise<void> {
  await watchPace(page);
  await page.goto('/index.html');
  await page.evaluate(() => window.ssHead.loadHead(true));
  expect(await page.evaluate(() => window.ssHead.startHead())).toEqual({ ok: true });
}

const frameCount = (page: Page): Promise<number> => page.evaluate(() => window.__ssHeadPace.frames.length);
const lastStatus = (page: Page): Promise<string | undefined> => page.evaluate(() => window.ssHead.report().statuses.at(-1));

test('PF-08 one tracked frame costs at most one frame of the target rate', async ({ page }, info) => {
  test.setTimeout(SETTLE_MS + SAMPLE_MS + 120_000);
  await startHead(page);
  await page.waitForTimeout(SETTLE_MS);
  const from = await page.evaluate(() => performance.now());
  await page.waitForTimeout(SAMPLE_MS);
  // The bar is FRAMES_MIN frames, not SAMPLE_MS of them: a slow host (4 to 7 frames a second on the CPU path) gets the time it needs to make them, never a lower bar.
  await expect.poll(() => page.evaluate((t) => window.__ssHeadPace.frames.filter((f) => f.at >= t).length, from), { timeout: SLOW_HOST_MS, message: 'frames processed after the model was warm' }).toBeGreaterThanOrEqual(FRAMES_MIN);
  await page.evaluate(() => window.ssHead.stopHead());

  const times = (await page.evaluate(() => window.__ssHeadPace.frames)).filter((f) => f.at >= from).map((f) => f.ms);
  expect(times.length, 'frames processed after the model was warm').toBeGreaterThanOrEqual(FRAMES_MIN);
  const slow = round1(p95(times));
  const worst = round1(Math.max(...times));
  writeResult({
    id: 'PF-08-FRAME', title: 'Head loop, one frame', budget: 'head-tracking frame <= 33 ms', budgetMs: FRAME_BUDGET_MS, unit: 'ms', status: slow <= FRAME_BUDGET_MS ? 'pass' : 'fail', n: times.length, p95: slow, max: worst,
    note: 'wall time of each video frame callback of the loop (landmarker, pipeline, paint), Chromium fake camera with no face, real MediaPipe model, one idle fixture page; p95 after a 3 s warm-up',
    gated: gatesTiming(),
  });
  info.annotations.push({ type: 'frame ms p95 / max', description: `${slow} / ${worst}` });
  const said = `p95 of ${times.length} frames, ms (slowest ${worst})`;
  if (gatesTiming()) expect(slow, said).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  else recordUngated(info, 'PF-08-FRAME', slow <= FRAME_BUDGET_MS, `${said}: ${slow} (budget ${FRAME_BUDGET_MS})`); // a shared runner: recorded, judged by the release run (timing-gate.ts)
});

test('the camera is asked for 320 by 240 and says it got them', async ({ page }) => {
  await startHead(page);
  const settings = await page.evaluate(() => window.__ssHeadPace.settings);
  expect(settings, 'one video track was opened').toHaveLength(1);
  expect(settings[0], 'the input size, px').toEqual({ width: HEAD_VIDEO_WIDTH, height: HEAD_VIDEO_HEIGHT });
  await page.evaluate(() => window.ssHead.stopHead());
});

test('a hidden tab pauses the loop and releases the camera; back in view it opens again and tracks', async ({ page }) => {
  await startHead(page);
  await expect.poll(() => frameCount(page), { timeout: SLOW_HOST_MS, message: 'frames are being processed' }).toBeGreaterThan(5);

  const setHidden = (hidden: boolean): Promise<void> =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);

  await setHidden(true);
  await expect.poll(() => lastStatus(page), { message: 'the loop says it is paused' }).toBe('paused');
  const frozen = await frameCount(page);
  await page.waitForTimeout(QUIET_MS);
  expect((await frameCount(page)) - frozen, 'frames processed while the tab is hidden (one may already have been in flight)').toBeLessThanOrEqual(1);
  expect((await page.evaluate(() => window.ssHead.report())).tracks, 'the camera is released').toEqual(['ended']);

  await setHidden(false);
  await expect.poll(async () => (await page.evaluate(() => window.ssHead.report())).getUserMediaCalls, { message: 'the camera is opened again' }).toBe(2);
  const resumed = await frameCount(page);
  await expect.poll(() => frameCount(page), { timeout: SLOW_HOST_MS, message: 'frames are processed again' }).toBeGreaterThan(resumed + FRAMES_MIN);
  await page.evaluate(() => window.ssHead.stopHead());
});
