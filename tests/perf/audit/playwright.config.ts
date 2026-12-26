/**
 * Where the sandbox audit's time goes, in all three engines (T-475; coordinator batch 2026-12-22):  npm run perf:audit
 * Own port (SS_PERF_AUDIT_PORT, default 10811) and folder, one worker, no CPU throttle (the CDP throttle is Chromium-only, and the question
 * here is how the engines compare). Results go through tests/perf/support/results.ts to .cache/conformance/perf.json as PF-17-*.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SS_PERF_AUDIT_PORT'] ?? 10_811);
if (!Number.isInteger(port) || port < 10_800 || port > 10_899) throw new Error(`SS_PERF_AUDIT_PORT must be 10800 to 10899, got "${process.env['SS_PERF_AUDIT_PORT']}"`);
const root = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: '*.pw.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 900_000,
  expect: { timeout: 30_000 },
  outputDir: fileURLToPath(new URL(`../../../.cache/perf-audit-${port}`, import.meta.url)),
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  webServer: { command: `node tests/support/serve.mjs hotel=${port}`, cwd: root, url: `http://127.0.0.1:${port}/`, reuseExistingServer: false, timeout: 15_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${port}` } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], baseURL: `http://localhost:${port}` } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], baseURL: `http://localhost:${port}` } },
  ],
});
