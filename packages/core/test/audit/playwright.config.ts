/**
 * Real-browser proof of the sandbox audit (iframe + self-hosted axe-core). Run from the
 * repository root:
 *   npx playwright test -c packages/core/test/audit/playwright.config.ts --project=chromium
 * Files are *.pw.ts so Vitest (which picks up *.test.ts) never loads them. Firefox and WebKit
 * projects are added once the Chromium run is green (VERIFY IN BROWSER markers in dom-sandbox.ts).
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  reporter: 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
