/**
 * Voice in a real browser, on a proof page (tests/voice/fixture) served with the hotel's own page CSP, read from
 * sites/hotel/_headers (tests/voice/serve.mjs). From the repository root:
 *   npx playwright test -c tests/voice/playwright.config.ts                      all three engines
 *   npx playwright test -c tests/voice/playwright.config.ts --project=chromium   one engine
 *   voice.pw.ts        the opt-in control, the confirm ladder with the real dialog, keyboard, aria, axe in every mode:
 *                      three engines (a fake recognizer stands in for the browser's and Moonshine, so no media is needed)
 *   voice-chunk.pw.ts  the built chunk with its own recognizers and the worker, under the CSP and Trusted Types, with
 *                      a fake microphone: Chromium only (--use-fake-device-for-media-stream is a Chromium switch)
 * global-setup builds the page, the voice chunk and its worker, and the stylesheet, and runs tools/fetch-models.mjs.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.SS_VOICE_PORT ?? 8792);

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  workers: 1, // one server
  retries: 0,
  reporter: 'list',
  timeout: 120_000,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: { command: `node serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/index.html`, reuseExistingServer: false, timeout: 30_000 },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], permissions: ['microphone'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
