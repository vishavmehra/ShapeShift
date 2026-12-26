/**
 * Real-browser proof of the visitor control surface (onboarding by preview, My settings, Show original, Forget me,
 * the kill switch) on a small fixture page served over http with the hotel's CSP. IndexedDB and WebCrypto need a
 * real origin, so this is not a file:// fixture. From the repository root:
 *   npx playwright test -c tests/onboarding/playwright.config.ts
 * Three engines. The page is served by tests/onboarding/serve.mjs; global-setup builds the fixture bundle.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.SS_ONBOARDING_PORT ?? 8793);

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  workers: 3,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: { command: `node serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/index.html`, reuseExistingServer: false, timeout: 30_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
