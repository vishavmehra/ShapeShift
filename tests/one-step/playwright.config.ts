/**
 * Component tests for the one-step and progress features (ss-progress, ss-undo, ss-help, ss-trust, the page language
 * and title): real browser, static fixture, three engines. From the repository root:
 *   npx playwright test -c tests/one-step/playwright.config.ts                      all three engines
 *   npx playwright test -c tests/one-step/playwright.config.ts --project=firefox    one engine
 * It reuses the catalog harness (packages/core/test/catalog/harness.ts: modes, themes, axe, forced colours, reflow).
 * Files are *.pw.ts so Vitest never loads them.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  timeout: 60_000, // docs/bugs.md B-060: the 30 s default fails axe and layout tests by timeout (never by assertion) when the machine is loaded
  ...(process.env['SS_PW_WORKERS'] === undefined ? {} : { workers: Number(process.env['SS_PW_WORKERS']) }), // B-060: SS_PW_WORKERS caps workers on a loaded machine; unset keeps Playwright's default
  reporter: 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
