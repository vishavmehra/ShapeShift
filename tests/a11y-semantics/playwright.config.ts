/**
 * Accessibility semantics in three engines (docs/testing.md §8.5, the items a script can decide): what the tree says
 * about live regions, field descriptions, radio groups, steppers, buttons, disclosures, lists and keyboard jumps, and
 * what the shaped booking does under forced colours and on input. From the repository root:
 *   npm run test:a11y-semantics                                                     all three engines
 *   npx playwright test -c tests/a11y-semantics/playwright.config.ts --project=webkit   one engine
 * Two kinds of file, both *.pw.ts (so Vitest never loads them):
 *   fixture   the real catalog in a static page over file://, through the catalog harness (packages/core/test/catalog)
 *   booking   the real hotel on a local server, driven by tests/fault/support/hotel-flow.ts (clock pinned, model unreachable)
 * What this proves is DOM-level: Playwright computes roles, names and descriptions itself, the same way in every engine.
 * It is not what a screen reader says: that stays a VERIFY IN SCREEN READER item (docs/testing.md §8.5).
 * Own port (SS_A11Y_PORT, default 10760), so it can run beside the e2e, regression and fault suites.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SS_A11Y_PORT'] ?? 10_760);
if (!Number.isInteger(port) || port < 10_750 || port > 10_769) throw new Error(`SS_A11Y_PORT must be 10750 to 10769, got "${process.env['SS_A11Y_PORT']}"`);
const root = fileURLToPath(new URL('../..', import.meta.url));
// The pinned world of the booking: hotel time is India (docs/content.md), the page words its dates for en-IN.
const use = { baseURL: `http://localhost:${port}`, timezoneId: 'Asia/Kolkata', locale: 'en-IN' } as const;

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  outputDir: fileURLToPath(new URL(`../../.cache/a11y-semantics-${port}`, import.meta.url)),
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
