/**
 * Real-browser proof of the keyboard adapter and the intent bus on the real catalog. From the repo root:
 *   npx playwright test -c packages/core/test/input/playwright.config.ts [--project=chromium|firefox|webkit]
 * No server: the page is a file:// fixture, so SS_E2E_PORT_BASE (the root e2e config) does not apply.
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
