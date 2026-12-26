/**
 * Real-browser proof of the head pointer's VERIFY IN BROWSER markers, on a minimal fixture page (not the
 * hotel). From the repository root:
 *   npx playwright test -c tests/head/playwright.config.ts
 * Chromium only: the fake camera flag (--use-fake-device-for-media-stream) is a Chromium switch. Firefox
 * and WebKit are listed so the run says, with a reason, that they were skipped; the head pointer's
 * real-camera support there is unproven (docs/testing.md §11).
 * The page is served with the hotel's CSP plus 'wasm-unsafe-eval' and the Trusted Types policy `ss-head`
 * (tests/head/serve.mjs). global-setup builds the fixture and the chunk and runs tools/fetch-models.mjs.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.SS_HEAD_PORT ?? 8791);

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  workers: 1, // one server with one tamper switch
  retries: 0,
  reporter: 'list',
  timeout: 90_000,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: { command: `node serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/index.html`, reuseExistingServer: false, timeout: 30_000 },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
