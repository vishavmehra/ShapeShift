/**
 * PF-09 (performance.md section 9.2): a 3 s utterance is transcribed within 1 s. Runs the BUILT voice chunk and its worker with the real
 * Moonshine files and Chromium's fake microphone, as voice-chunk.pw.ts does. Run: npx playwright test -c tests/voice/playwright.config.ts voice-latency
 *
 * What is timed: from the click on Done (the end of the audio) to the moment the status stops saying it is working out what was said,
 * read on every animation frame. That is the whole path: the worker's inference, the matcher and the control's repaint. What is NOT
 * tested: what the model hears. The fake device plays a periodic beep, not speech (tests/fixtures/voice/wav.ts says the same for its
 * clips), so the transcript is empty or noise and this timing is the model's cost on 3 s of audio, nothing about recognition quality.
 * VERIFY IN BROWSER: that the fake device's beep is long enough to fill 3 s of captured audio (the capture is cut at Done, not at the beep).
 * VERIFY IN BROWSER: Moonshine on a real phone, where the time is longer (D-181 / performance.md section 9.1 says what is measured on which host).
 *
 * The budget is a test constant (D-208, NEW-26): performance.md section 9.2 PF-09. It lives in tests/perf/support/budgets.ts (TRANSCRIPT_MAX_MS, with its doc line).
 */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { TRANSCRIPT_MAX_MS } from '../perf/support/budgets';
import { writeResult } from '../perf/support/results';

const UTTERANCE_MS = 3_000; // performance.md 9.2 PF-09: "Voice 3 s utterance"
const ROUNDS = 3; // the first is the cold one (the model compiles on first use); the worst of the rounds is judged
const WORKING = /Working out what you said/;

const control = (page: Page): Locator => page.locator('ss-voice-control');
const button = (page: Page, name: string): Locator => control(page).getByRole('button', { name, exact: true });
const status = (page: Page): Locator => control(page).getByRole('status');

test.skip(({ browserName }) => browserName !== 'chromium', 'fake media is a Chromium switch');
test.beforeEach(({}, info) =>
  test.skip(!existsSync(`${info.project.testDir}/../../models/voice/moonshine/encoder_model_quantized.onnx`), 'the voice model is not in models/voice (run: node tools/fetch-models.mjs --feature voice)'),
);
test.setTimeout(420_000);

/** Milliseconds from the Done click until the status no longer says it is working, on every animation frame. */
async function transcribed(page: Page): Promise<number> {
  const began = Date.now();
  await button(page, 'Done').click();
  await page.waitForFunction(
    (working) => {
      const text = document.querySelector('ss-voice-control [role="status"]')?.textContent ?? '';
      return text !== '' && !new RegExp(working).test(text) && !/Listening/.test(text);
    },
    WORKING.source,
    { polling: 'raf', timeout: 90_000 },
  );
  return Date.now() - began;
}

test('PF-09 a 3 s utterance is transcribed within 1 s', async ({ page }, info) => {
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined, configurable: true }); // so Moonshine is the recognizer
  });
  await page.goto('/index.html?real=1');
  await button(page, 'Turn on voice').click();
  await button(page, 'Download voice files').click();
  await expect(status(page)).toHaveText('Voice is on. Press Talk, then say what you want.', { timeout: 150_000 });

  const times: number[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    await button(page, 'Talk').click();
    await expect(status(page)).toHaveText('Listening…');
    await page.waitForTimeout(UTTERANCE_MS + (i === 0 ? 5_000 : 0)); // the first microphone stream of a fresh browser takes seconds to arrive
    times.push(await transcribed(page));
    await expect(button(page, 'Talk')).toBeVisible(); // ready for the next round
  }

  const worst = Math.max(...times);
  writeResult({
    id: 'PF-09', title: 'Voice, 3 s utterance', budget: 'transcript <= 1 s', budgetMs: TRANSCRIPT_MAX_MS, unit: 'ms', status: worst <= TRANSCRIPT_MAX_MS ? 'pass' : 'fail', n: times.length, p95: worst, max: worst, samples: times,
    note: 'Done click to the status leaving "working out" (every animation frame); real Moonshine files, Chromium fake microphone (a beep, not speech: the model is timed, what it hears is not tested); the first round is the cold one',
  });
  info.annotations.push({ type: 'ms per round', description: times.join(', ') });
  expect(worst, `slowest of ${ROUNDS} rounds: ${times.join(', ')} ms`).toBeLessThanOrEqual(TRANSCRIPT_MAX_MS);
});
