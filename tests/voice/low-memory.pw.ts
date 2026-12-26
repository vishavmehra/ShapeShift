/**
 * T-540 (performance.md §9B): on a device that reports `navigator.deviceMemory` of 2 GB or less (DEVICE_MEMORY_LOW_GB, thresholds.ts, NEW-30), voice shows a warning
 * BEFORE its code and model load, and nothing is fetched until the visitor goes on. Built by b4b (2026-12-26): input/controls/device-memory.ts, voice-view.ts
 * 'low-memory', head-view.ts 'memory', ss-voice-control.ts `lowMemory`, shell/ext/voice.ts and head.ts (their `lowMemoryGb` defaults to the limit), and the fixture page
 * (fixture/page.ts) sets `voice.lowMemory` the way the extension does; unit tests in packages/core/test/input/controls/low-memory.test.ts. A real test since b9b flipped it
 * (2026-12-26); written, NOT run. Chromium only: `deviceMemory` is a Chromium API (Firefox and Safari report none, and the doc says "where available").
 * The words are core copy `input.voice.status.low_memory` ("This device has little memory, ..."); the /memory/i match is tight enough while that sentence names memory.
 */
import { expect, test } from '@playwright/test';

test.skip(({ browserName }) => browserName !== 'chromium', 'navigator.deviceMemory exists in Chromium only');

test('a device with 2 GB or less is warned before the voice files are fetched, and none are fetched until the visitor goes on', async ({ page }) => {
  // VERIFY IN CHROMIUM: navigator.deviceMemory is a read-only getter on Navigator.prototype, so defineProperty on the instance shadows it
  await page.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true }));
  const fetched: string[] = [];
  page.on('request', (r) => { if (/\/shapeshift-(voice|voice-worker|head)\.js$|\/models\//.test(new URL(r.url()).pathname)) fetched.push(new URL(r.url()).pathname); });
  await page.goto('/index.html');
  const control = page.locator('ss-voice-control');
  await control.getByRole('button', { name: 'Turn on voice', exact: true }).click();
  await expect(control.getByRole('status'), 'a warning in the status line').toHaveText(/memory/i);
  expect(fetched, 'no voice code or model before the visitor goes on').toEqual([]);
});
