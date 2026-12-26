/**
 * The Concierge output path in a real browser (S-20): the log, sentence-by-sentence streaming, the per-sentence
 * fidelity check, the 5-sentence cap, suggestions, the waiting notices, and the rule that a live-region addition never
 * lands on a screen change. A fake turn stands in for the model, so this runs with no network and no key.
 * From the repository root:
 *   npx playwright test -c tests/concierge/playwright.config.ts                      all three engines
 *   npx playwright test -c tests/concierge/playwright.config.ts --project=firefox    one engine
 * Files are *.pw.ts so Vitest never loads them. global-setup bundles the fixture (axe-core, the catalog, the Concierge).
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
