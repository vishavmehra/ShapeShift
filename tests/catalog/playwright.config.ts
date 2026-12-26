/**
 * The catalog contract harness (T-375): one table row per component that has no test of its own, and a guard that names every
 * catalog component no test mentions. Real browser, static fixture, three engines. From the repository root:
 *   npx playwright test -c tests/catalog/playwright.config.ts                      all three engines
 *   npx playwright test -c tests/catalog/playwright.config.ts --project=firefox    one engine
 * It reuses the catalog harness (packages/core/test/catalog/harness.ts: modes, themes, axe, forced colours, reflow).
 * Files are *.pw.ts so Vitest (which picks up *.test.ts) never loads them.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  timeout: 60_000, // docs/bugs.md B-060: the 30 s default fails axe and layout tests by timeout (never by assertion) when the machine is loaded
  ...(process.env['SS_PW_WORKERS'] === undefined ? {} : { workers: Number(process.env['SS_PW_WORKERS']) }), // B-060: SS_PW_WORKERS caps workers on a loaded machine; unset keeps Playwright's default
  retries: 0, // flaky-test policy (docs/testing.md §13): find the cause, never mask it
  reporter: 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
