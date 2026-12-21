/**
 * Real-browser proof of the sandbox audit (iframe + self-hosted axe-core), served over http with
 * the hotel's real CSP (global-setup.ts). Run from the repository root:
 *   npx playwright test -c packages/core/test/audit/playwright.config.ts
 * (add --project=chromium, firefox or webkit for one engine). Files are *.pw.ts so Vitest (which
 * picks up *.test.ts) never loads them.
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
