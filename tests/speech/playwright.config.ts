/**
 * Speech output in a real browser (docs: accessibility 1.4.2, design-doc §16 and §20): the toggle's keyboard path, axe in
 * every mode and theme, no speech in lean mode, and speech stops on a screen change. A static fixture over file://,
 * built by global-setup; no server. From the repository root:
 *   npm run test:speech                                                       all three engines
 *   npx playwright test -c tests/speech/playwright.config.ts --project=firefox   one engine
 * The speaking is proven against a fake synthesis (it records what was asked and plays the browser's part), because
 * headless engines have no reliable voices. One spec also runs the REAL speechSynthesis API when the engine has a
 * device-local voice, to settle the `VERIFY IN BROWSER` markers in output/synth.ts; it says why when it cannot.
 * Files are *.pw.ts so Vitest (which picks up *.test.ts) never loads them.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.pw.ts',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  timeout: 60_000, // docs/bugs.md B-060: the 30 s default fails browser tests by timeout (never by assertion) when the machine is loaded
  ...(process.env['SS_PW_WORKERS'] === undefined ? {} : { workers: Number(process.env['SS_PW_WORKERS']) }), // B-060: SS_PW_WORKERS caps workers on a loaded machine
  retries: 0, // flaky-test policy (docs/testing.md §13): find the cause, never mask it
  reporter: 'list',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
