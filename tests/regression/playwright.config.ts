/**
 * Regression suite config (docs/testing.md §9, §13): pinned snapshots of the hotel booking's screens and of the gate
 * journey, compared byte for byte. Everything that could move a byte is pinned: the clock (page.clock.install in the driver),
 * the data (the hotel's seeded demo store), the time zone, the locale, the viewport.
 *
 *   npm run regression                                 compare (Chromium)
 *   REGRESSION_UPDATE=1 npm run regression             rewrite the snapshots: the ONLY way they change
 *   npx playwright test -c tests/regression/playwright.config.ts --project=chromium
 *
 * Own port (SS_REGRESSION_PORT, default 10720) and output folder, so it can run next to the e2e and fault runs.
 * One worker per file would not change a byte; the snapshot is written by the one test that owns it.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SS_REGRESSION_PORT'] ?? 10_720);
if (!Number.isInteger(port) || port < 10_700 || port > 10_799) throw new Error(`SS_REGRESSION_PORT must be 10700 to 10799, got "${process.env['SS_REGRESSION_PORT']}"`);
const root = fileURLToPath(new URL('../..', import.meta.url));
// The pinned world: hotel time is India (docs/content.md), and the page words its dates for en-IN.
const use = { baseURL: `http://localhost:${port}`, timezoneId: 'Asia/Kolkata', locale: 'en-IN' } as const;

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  outputDir: fileURLToPath(new URL(`../../.cache/regression-${port}`, import.meta.url)),
  forbidOnly: !!process.env['CI'],
  retries: 0, // docs/testing.md §13: find the cause, never mask it
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `node tests/support/serve.mjs hotel=${port}`,
    cwd: root,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false, // a taken port must fail loudly, not test someone else's server
    timeout: 15_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...use } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], ...use } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], ...use } },
  ],
});
