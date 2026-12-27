/**
 * Root Playwright config: e2e only (docs/testing.md §6, §11). Run from the repository root.
 *
 *   npm run e2e                             e2e in Chromium, Firefox and WebKit (a new machine needs `npx playwright install` once)
 *   npx playwright test --project=e2e-chromium   one engine
 *   npm run test:catalog                    component specs: they have their own config,
 *                                           packages/core/test/catalog/playwright.config.ts (not part of this file)
 *
 * Projects
 *   e2e-chromium    tests/e2e/*.spec.ts and tests/redteam/*.spec.ts against the local sites
 *   e2e-firefox     needs the Firefox build from `npx playwright install firefox`
 *   e2e-webkit      needs `npx playwright install webkit`; WebKit on Windows is a weaker match for Safari than macOS (docs/testing.md §11)
 *
 * Servers: ONE static server process (tests/support/serve.mjs, node:http, no dependencies) with one
 * port per site, so each site is its own origin as in production: hotel 8781, taxi 8782, steward
 * 8783 (ports live in tests/support/sites.ts; SS_E2E_PORT_BASE moves all three for a parallel run; a taken port fails the run, SS_E2E_REUSE=1 opts in to a server you started). Chosen over one port with path prefixes because
 * origin isolation matters for the privacy tests (profile stays in its origin) and root-absolute
 * URLs such as /llm/v1 must work unchanged.
 */
import { defineConfig, devices } from '@playwright/test';
import { DEFAULT_PORT_BASE, PORT_BASE, SITE_PORTS, SITE_URLS } from './tests/support/sites';

const ports = Object.entries(SITE_PORTS).map(([name, port]) => `${name}=${port}`);
// e2e and the red-team specs (docs/audit.md §6C) run against the same local sites, so they share the projects.
const e2e = {
  testDir: 'tests',
  testMatch: ['e2e/**/*.spec.ts', 'redteam/**/*.spec.ts'],
  // On CI a failed test keeps its trace (console, network, DOM per action) in test-results/, which the e2e job uploads on failure.
  use: { baseURL: SITE_URLS.hotel, trace: process.env.CI ? 'retain-on-failure' : 'off' },
};
const ownRun = PORT_BASE !== DEFAULT_PORT_BASE; // SS_E2E_PORT_BASE set: a parallel run with its own server and folder

export default defineConfig({
  globalSetup: './tests/support/global-setup.ts', // bundles the core modules for the seam test page
  timeout: 60_000, // docs/bugs.md B-060: the 30 s default fails the 320 px axe specs by timeout (never by assertion) on a loaded machine; a spec that needs more says test.slow()
  fullyParallel: true,
  outputDir: ownRun ? `.cache/e2e-${PORT_BASE}` : 'test-results', // a run clears its folder when it starts; two runs must not share one
  forbidOnly: !!process.env.CI,
  retries: 0, // flaky-test policy (docs/testing.md §13): find the cause, never mask it
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `node tests/support/serve.mjs ${ports.join(' ')}`,
    url: `http://127.0.0.1:${SITE_PORTS.hotel}/`,
    // A taken port must fail loudly: whatever answers on 8781 may be `npm run dev`, not this server, and the specs would test the wrong site.
    // To reuse a server you started yourself (`node tests/support/serve.mjs hotel=8781 taxi=8782 steward=8783`), set SS_E2E_REUSE=1 (never in CI, never with SS_E2E_PORT_BASE).
    reuseExistingServer: process.env['SS_E2E_REUSE'] === '1' && !process.env.CI && !ownRun,
    timeout: 15_000,
  },
  projects: [
    { name: 'e2e-chromium', ...e2e, use: { ...devices['Desktop Chrome'], ...e2e.use } },
    { name: 'e2e-firefox', ...e2e, use: { ...devices['Desktop Firefox'], ...e2e.use } },
    { name: 'e2e-webkit', ...e2e, use: { ...devices['Desktop Safari'], ...e2e.use } },
  ],
});
