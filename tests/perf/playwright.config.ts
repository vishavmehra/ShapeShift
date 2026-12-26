/**
 * Performance suite config (docs/performance.md §9.2, §9N): PF-01 to PF-23, its own server: the hotel on the port, the taxi on the next, the steward on the one after (PF-24 reads the other two sites).
 *
 *   npm run perf                                            Chromium (CDP: the 4x CPU throttle is Chromium-only)
 *
 * Own port (SS_PERF_PORT, default 10810) and output folder, so it can run next to the e2e, fault and regression runs.
 * One worker, no parallelism: a timing taken while another test loads the machine is not a measurement. Results go to
 * test-results/perf/*.json for /conformance (tests/perf/support/results.ts). Tests use `localhost` like the other suites.
 * The 4x throttle approximates the reference device (performance.md §1); it is set per page in tests/perf/support/page.ts.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SS_PERF_PORT'] ?? 10_810);
// 10800 to 10897 is this suite's own family; 11000 and up is for agents that run suites side by side, each on its own base (the taxi and the steward take the next two ports)
if (!Number.isInteger(port) || !((port >= 10_800 && port <= 10_897) || (port >= 11_000 && port <= 64_990))) throw new Error(`SS_PERF_PORT must be 10800 to 10897 or 11000 to 64990 (the taxi and the steward take the next two ports), got "${process.env['SS_PERF_PORT']}"`);
const root = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 900_000, // three whole bookings at 4x throttle share one hook
  expect: { timeout: 30_000 },
  outputDir: fileURLToPath(new URL(`../../.cache/perf-${port}`, import.meta.url)),
  forbidOnly: !!process.env['CI'],
  retries: 0, // docs/testing.md §13: find the cause, never mask it
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  webServer: {
    command: `node tests/support/serve.mjs hotel=${port} taxi=${port + 1} steward=${port + 2}`,
    cwd: root,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false, // a taken port must fail loudly, not time someone else's server
    timeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${port}` } }],
});
