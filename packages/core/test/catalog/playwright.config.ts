/**
 * Component tests for the catalog (L0, docs/testing.md §5): real browser, static fixture,
 * no Playwright component-testing package. Run from the repository root:
 *   npx playwright test -c packages/core/test/catalog/playwright.config.ts                    all three engines
 *   npx playwright test -c packages/core/test/catalog/playwright.config.ts --project=firefox  one engine
 * Files are *.pw.ts so Vitest (which picks up *.test.ts) never loads them.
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
