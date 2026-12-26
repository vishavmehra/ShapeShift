/**
 * Settles the head pointer's `VERIFY IN BROWSER` markers in real Chromium with a fake camera, on the fixture
 * page in tests/head/fixture (served with the hotel's CSP plus 'wasm-unsafe-eval' and Trusted Types policy
 * `ss-head`). Run: npx playwright test -c tests/head/playwright.config.ts
 *   loop.ts       requestVideoFrameCallback on a detached muted video; stopping ends the camera's tracks
 *   targets.ts    a host with no box, inert, disabled, [data-ss-no-dwell], and a modal dialog over the page
 *   ring.ts       the overlay inside an open dialog is drawn above it; in <body> it is behind it
 *   landmarker.ts + head-entry/entry.ts   the real chunk and MediaPipe under that CSP, the hash check, the flag
 * Not settled here: the camera light going off (a manual check), a real face (the fake camera has none, so
 * the per-frame landmark result is not asserted), Firefox and WebKit.
 */
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';

test.beforeEach(async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium only: --use-fake-device-for-media-stream is a Chromium switch, and the head pointer is unproven on a real camera in Firefox and WebKit (docs/testing.md §11)');
  await page.goto('/index.html');
});

const root = (info: { project: { testDir: string } }): string => `${info.project.testDir}/../..`;
const TELEMETRY = 'odml.pa.googleapis.com';
const NO_CHUNK = 'the head chunk is not built: install @mediapipe/tasks-vision 1.5.0, or set SHAPESHIFT_MEDIAPIPE_DIR to an unpacked copy, then run again';
const NO_MODELS = 'models/head is empty: run `node tools/fetch-models.mjs` once (it needs the network for the first download)';

test('requestVideoFrameCallback fires on a detached, muted video fed by the camera, and its times only go forward', async ({ page }) => {
  const r = await page.evaluate(() => window.ssHead.cameraFrames(8));
  expect(r.connected).toBe(false);
  expect(r.nows).toHaveLength(8);
  expect(r.nows.every((t, i) => i === 0 || t > (r.nows[i - 1] ?? Infinity))).toBe(true);
  expect(r.tracks).toEqual(['live']);
});

test('stopping the camera ends every track, twice is harmless, and the video is cleared', async ({ page }) => {
  await page.evaluate(() => window.ssHead.cameraFrames(2));
  const r = await page.evaluate(() => window.ssHead.cameraStop());
  expect(r.tracks.length).toBeGreaterThan(0);
  expect(r.tracks.every((s) => s === 'ended')).toBe(true);
  expect(r.srcObjectCleared).toBe(true);
});

test('targets: a host with no box is no problem; disabled, aria-disabled and inert are never enabled; [data-ss-no-dwell] is never enabled', async ({ page }) => {
  const by = async (): Promise<Record<string, { enabled: boolean; visible: boolean }>> =>
    Object.fromEntries((await page.evaluate(() => window.ssHead.describeTargets())).map((t) => [t.id, { enabled: t.enabled, visible: t.visible }]));
  const before = await by();
  expect(before.plain).toEqual({ enabled: true, visible: true });
  expect(before.inner).toEqual({ enabled: true, visible: true }); // the button inside <x-btn style="display: contents">
  expect(before.off?.enabled).toBe(false);
  expect(before['aria-off']?.enabled).toBe(false);
  expect(before['inert-btn']?.enabled).toBe(false);
  const inertHit = await page.evaluate(() => window.ssHead.hitAt('inert-btn'));
  test.info().annotations.push({ type: 'elementFromPoint at an inert button', description: String(inertHit) });
});

test('targets: with a modal dialog open the page behind it is not reachable, its No is, and its Yes (no-dwell) is not enabled', async ({ page }) => {
  await page.evaluate(() => window.ssHead.openDialog());
  const rows = await page.evaluate(() => window.ssHead.describeTargets());
  const by = Object.fromEntries(rows.map((t) => [t.id, t]));
  const behind = await page.evaluate(() => window.ssHead.hitAt('plain'));
  test.info().annotations.push({ type: 'elementFromPoint over the backdrop', description: String(behind) });
  expect(by.plain?.visible).toBe(false);
  expect(by.inner?.visible).toBe(false);
  expect(by.no).toEqual({ id: 'no', enabled: true, visible: true });
  expect(by.yes).toEqual({ id: 'yes', enabled: false, visible: true });
  // whatever else is true, nothing that is enabled and visible is outside the dialog or marked no-dwell
  const usable = rows.filter((t) => t.enabled && t.visible).map((t) => t.id);
  expect(usable).toEqual(['no']);
  await page.evaluate(() => window.ssHead.closeDialog());
  expect((await page.evaluate(() => window.ssHead.describeTargets())).find((t) => t.id === 'plain')?.visible).toBe(true);
});

test('the overlay: in <body> it is hidden by an open dialog, inside the dialog it is drawn above it, and it goes back when the dialog closes', async ({ page }) => {
  await page.evaluate(() => window.ssHead.openDialog());
  const no = await page.evaluate(() => window.ssHead.centreOf('no'));
  const clip = { x: no.x - 60, y: no.y - 60, width: 120, height: 120 };
  const base = await page.screenshot({ clip });

  await page.evaluate((at) => (window.ssHead.newPainter('body'), window.ssHead.draw(at, 0.5)), no);
  expect(await page.evaluate(() => window.ssHead.overlayParents())).toEqual(['body', 'body']);
  expect((await page.screenshot({ clip })).equals(base)).toBe(true); // behind the dialog: nothing changed

  await page.evaluate((at) => (window.ssHead.newPainter('dialog'), window.ssHead.draw(at, 0.5)), no);
  expect(await page.evaluate(() => window.ssHead.overlayParents())).toEqual(['#dlg', '#dlg']);
  expect((await page.screenshot({ clip })).equals(base)).toBe(false); // above it: the ring and dot are there

  await page.evaluate(() => window.ssHead.closeDialog());
  await page.evaluate(() => window.ssHead.draw({ x: 400, y: 400 }, 0));
  expect(await page.evaluate(() => window.ssHead.overlayParents())).toEqual(['body', 'body']);
  await page.evaluate(() => window.ssHead.clearPainter());
  expect(await page.evaluate(() => window.ssHead.overlayParents())).toEqual([]);
});

test('the overlay never takes a click or a tap: pointer-events none, so what is under it is what is hit', async ({ page }) => {
  await page.evaluate(() => (window.ssHead.newPainter('dialog'), window.ssHead.draw({ x: 140, y: 44 }, 1))); // on the Plain button
  expect(await page.evaluate(() => window.ssHead.hitAt('plain'))).toBe('#plain');
});

test('the flag: with enabled false, start() does nothing and the camera is never asked for', async ({ page }, info) => {
  test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), NO_CHUNK);
  await page.evaluate(() => window.ssHead.loadHead(false));
  expect(await page.evaluate(() => window.ssHead.startHead())).toEqual({ ok: false, reason: 'disabled' });
  const r = await page.evaluate(() => window.ssHead.report());
  expect(r).toMatchObject({ getUserMediaCalls: 0, statuses: [] });
});

test('the real chunk starts under the page CSP and Trusted Types, loads MediaPipe, and stop() releases the camera', async ({ page }, info) => {
  test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), NO_CHUNK);
  test.skip(!existsSync(`${root(info)}/models/head/face_landmarker.task`), NO_MODELS);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // every http(s) request the page, its workers or the loader make; the browser never sends one the CSP blocks
  const own = new URL(page.url()).origin;
  const foreign: string[] = [];
  page.context().on('request', (r) => /^https?:/.test(r.url()) && new URL(r.url()).origin !== own && foreign.push(r.url()));
  await page.evaluate(() => window.ssHead.loadHead(true));
  expect(await page.evaluate(() => window.ssHead.startHead())).toEqual({ ok: true });
  await page.waitForTimeout(1500); // frames flow; the fake camera has no face, so it stays calibrating
  const running = await page.evaluate(() => window.ssHead.report());
  expect(running.statuses).toEqual(['loading', 'calibrating']);
  expect(running.violations).toEqual([]);
  expect(running.getUserMediaCalls).toBe(1);
  expect(running.tracks).toEqual(['live']);
  await page.evaluate(() => window.ssHead.stopHead());
  const stopped = await page.evaluate(() => window.ssHead.report());
  expect(stopped.tracks).toEqual(['ended']);
  expect(stopped.statuses.at(-1)).toBe('off');
  // MediaPipe 1.5.0 sends usage metrics to Google (odml.pa.googleapis.com) when a task closes, with no switch to turn that off
  // (vision_bundle.mjs, the logger class that calls odml.pa.googleapis.com/v1/log). The page's connect-src 'self'
  // is what stops it. Prove that is the only thing the CSP had to stop, and that nothing else went wrong.
  // close() is what fires it in the fake run: nothing was blocked while it ran, and at least one block came after stop().
  expect(stopped.violations.length).toBeGreaterThanOrEqual(1);
  expect(stopped.violations.every((v) => v.startsWith('connect-src ') && v.includes(TELEMETRY))).toBe(true);
  expect(foreign).toEqual([]); // nothing left the device: no request to any other origin, the blocked one included
  const stray = errors.filter((e) => !e.startsWith('INFO: ') && !e.includes(TELEMETRY));
  expect(stray).toEqual([]);
});

test('a model that does not match its hash is refused before MediaPipe or the camera is touched', async ({ page, request }, info) => {
  test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), NO_CHUNK);
  test.skip(!existsSync(`${root(info)}/models/head/face_landmarker.task`), NO_MODELS);
  await request.get('/__tamper?on=1');
  try {
    await page.evaluate(() => window.ssHead.loadHead(true));
    expect(await page.evaluate(() => window.ssHead.startHead())).toEqual({ ok: false, reason: 'model-integrity' });
    expect(await page.evaluate(() => window.ssHead.report())).toMatchObject({ getUserMediaCalls: 0, statuses: ['loading', 'unavailable'] });
  } finally {
    await request.get('/__tamper?on=0');
  }
});
