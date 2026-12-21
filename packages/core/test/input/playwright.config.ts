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
  reporter: 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
