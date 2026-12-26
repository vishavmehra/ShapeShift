/**
 * The BUILT voice chunk and its worker under the hotel's page policy (script-src 'self' 'wasm-unsafe-eval', Trusted Types
 * with ss-voice), with the real Moonshine files, a fake microphone (Chromium's --use-fake-device-for-media-stream) and no
 * fake recognizer (the page is opened with ?real=1). Chromium only: the fake-media switches are Chromium's.
 * Proves: the Worker starts from a TrustedScriptURL and the model runs with no CSP or Trusted Types violation; every
 * request stays on this origin; the microphone is opened once, only by Talk, and its tracks end; a changed model or runtime
 * file is refused with the microphone never opened.
 */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const control = (page: Page): Locator => page.locator('ss-voice-control');
const button = (page: Page, name: string): Locator => control(page).getByRole('button', { name, exact: true });
const status = (page: Page): Locator => control(page).getByRole('status');

test.skip(({ browserName }) => browserName !== 'chromium', 'fake media is a Chromium switch');
test.beforeEach(({}, info) =>
  test.skip(!existsSync(`${info.project.testDir}/../../models/voice/moonshine/encoder_model_quantized.onnx`), 'the voice model is not in models/voice (run: node tools/fetch-models.mjs --feature voice)'),
);
test.setTimeout(240_000);

declare global {
  interface Window {
    __mic: { calls: number; tracks: MediaStreamTrack[] };
    __violations: string[];
  }
}

/**
 * Count microphone requests and keep the tracks; collect every CSP or Trusted Types violation. The browser's own
 * Web Speech is hidden, as it is in Firefox and Safari, so the recognizer under test is Moonshine: Playwright's
 * Chromium 161 crashes the page on SpeechRecognition.available({ processLocally: true }) (found 2026-12-22).
 */
async function watch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined, configurable: true });
    window.__mic = { calls: 0, tracks: [] };
    window.__violations = [];
    const devices = navigator.mediaDevices;
    const real = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (c) => {
      window.__mic.calls += 1;
      const stream = await real(c);
      window.__mic.tracks.push(...stream.getTracks());
      return stream;
    };
    document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
}

async function start(page: Page): Promise<void> {
  await watch(page);
  await page.goto('/index.html?real=1');
  await button(page, 'Turn on voice').click();
}

const mic = (page: Page) => page.evaluate(() => ({ calls: window.__mic.calls, live: window.__mic.tracks.filter((t) => t.readyState === 'live').length }));
const tamper = (page: Page, file: string) => page.request.get(`/__tamper?file=${encodeURIComponent(file)}`);

test.afterEach(async ({ page }) => void (await tamper(page, 'off')));

test('the real download and model run under the page policy: same origin only, no violation, the microphone only for Talk', async ({ page, baseURL }) => {
  const seen: string[] = [];
  page.context().on('request', (r) => seen.push(r.url())); // workers' requests too
  await start(page);
  await expect(status(page)).toHaveText(/one-time download/);
  await expect(control(page)).toContainText(/The download is about \d+ MB\./);
  expect(await mic(page)).toEqual({ calls: 0, live: 0 });

  await button(page, 'Download voice files').click();
  await expect(status(page)).toHaveText('Voice is on. Press Talk, then say what you want.', { timeout: 150_000 });
  expect(await mic(page)).toEqual({ calls: 0, live: 0 }); // the model is loaded; the microphone still is not

  await button(page, 'Talk').click();
  await expect(status(page)).toHaveText('Listening…');
  // "Listening…" shows at the press; the first microphone stream of a fresh browser takes several seconds to arrive
  await expect.poll(() => mic(page), { timeout: 40_000 }).toEqual({ calls: 1, live: 1 });
  await page.waitForTimeout(1_500); // the fake device plays a beep
  await button(page, 'Done').click();
  await expect(status(page)).not.toHaveText('Listening…');
  await expect(status(page)).not.toHaveText('Working out what you said…', { timeout: 90_000 });
  expect(await mic(page)).toEqual({ calls: 1, live: 0 }); // closed again
  expect(await page.evaluate(() => window.ssVoiceTest.runtime())).toMatchObject({ booked: 0 }); // a beep books nothing

  const origin = new URL(baseURL ?? '').origin;
  expect(seen.filter((u) => /^https?:/.test(u) && new URL(u).origin !== origin)).toEqual([]);
  for (const part of ['moonshine/encoder_model_quantized.onnx', 'moonshine/decoder_model_merged_quantized.onnx', 'moonshine/tokenizer.json', 'ort/ort-wasm-simd-threaded.wasm']) {
    expect(seen.some((u) => u.includes(`/shapeshift/models/${part}`)), part).toBe(true);
  }
  expect(await page.evaluate(() => window.__violations)).toEqual([]);
});

for (const file of ['moonshine/encoder', 'moonshine/decoder', 'moonshine/tokenizer', 'ort/ort-wasm-simd-threaded.wasm']) {
  test(`a changed file (${file}) is refused in words, nothing is installed, and the microphone is never opened`, async ({ page }) => {
    await tamper(page, file);
    await start(page);
    await expect(button(page, 'Download voice files')).toBeVisible();
    await button(page, 'Download voice files').click();
    await expect(status(page)).toContainText('did not match what was expected', { timeout: 150_000 });
    await expect(button(page, 'Download voice files')).toBeVisible(); // the same way to try again
    expect(await mic(page)).toEqual({ calls: 0, live: 0 });
  });
}
