/**
 * Fault suite config (docs/testing.md §7, bugs.md §4B): one spec per fault, its own server: the hotel on the port, the Steward on the next one (fx11 drives it).
 *
 *   npm run fault                                              Chromium
 *   npx playwright test -c tests/fault/playwright.config.ts --project=firefox   (needs `npx playwright install firefox`)
 *
 * Own port (SS_FAULT_PORT, default 10710) and own output folder, so it can run next to the e2e run and the
 * regression run. Tests use `localhost` (the dev-only fault hooks are allowed there), the server binds 127.0.0.1.
 * No global setup: the faults drive the hotel's built engine (sites/hotel/shapeshift/), not the seam page.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SS_FAULT_PORT'] ?? 10_710);
// 10700 to 10798 is this suite's own family; 11000 and up is for agents that run suites side by side, each on its own base (the Steward takes the next port)
if (!Number.isInteger(port) || !((port >= 10_700 && port <= 10_798) || (port >= 11_000 && port <= 64_990))) throw new Error(`SS_FAULT_PORT must be 10700 to 10798 or 11000 to 64990 (the Steward takes the next port), got "${process.env['SS_FAULT_PORT']}"`);
const root = fileURLToPath(new URL('../..', import.meta.url));
const use = { baseURL: `http://localhost:${port}` };

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  timeout: 90_000, // a whole booking is 8 to 12 s alone and several times that on a loaded machine (docs/bugs.md B-060)
  expect: { timeout: 10_000 },
  outputDir: fileURLToPath(new URL(`../../.cache/fault-${port}`, import.meta.url)),
  forbidOnly: !!process.env['CI'],
  retries: 0, // docs/testing.md §13: find the cause, never mask it
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `node tests/support/serve.mjs hotel=${port} steward=${port + 1}`,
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
