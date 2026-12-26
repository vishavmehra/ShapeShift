/**
 * Hindi render proof: a booking screen with the real catalog and the Hindi tables, under
 * <html lang="hi">, in three engines. Own config, so `npm run e2e` does not pick it up. From the
 * repository root: `npm run test:i18n` or
 *   npx playwright test -c tests/i18n/playwright.config.ts [--project=chromium|firefox|webkit]
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  timeout: 60_000, // docs/bugs.md B-060: the 30 s default fails axe and layout tests by timeout (never by assertion) when the machine is loaded
  ...(process.env['SS_PW_WORKERS'] === undefined ? {} : { workers: Number(process.env['SS_PW_WORKERS']) }), // B-060: SS_PW_WORKERS caps workers on a loaded machine; unset keeps Playwright's default
  retries: 0,
  reporter: 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
