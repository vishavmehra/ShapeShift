/**
 * Production smoke (docs/submission.md section 10 steps 2-3; gap G-S21). One config, driven by BASE_URL: the same specs run against
 * `npm run dev` (a free rehearsal on localhost, the mock proxy) and against the deployed sites.
 *
 *   npm run dev                                                   (a second terminal; hotel 8781, taxi 8782, steward 8783)
 *   npm run test:prod-smoke                                       rehearsal on localhost, three engines
 *   BASE_URL=https://shapeshift-hotel.pages.dev SS_SMOKE_REAL=1 npm run test:prod-smoke -- --project=chromium
 *
 * It REFUSES any origin that is not localhost unless SS_SMOKE_REAL=1: the specs make real bookings (in the demo stores) and real model calls
 * (the Concierge, the Steward, a few provider calls), and the daily model cap is shared with the judges. No ?ss_test flag exists in the product,
 * so a production run cannot be told apart from a visitor's: run it once, early, not in a loop.
 *
 * Projects: `self` is the pure tests of the target rules (no browser, no network); chromium, firefox and webkit run the specs, one worker, one
 * after the other (gentle on the free tiers). A fresh browser context per test is a fresh profile: no cookie, no storage.
 */
import { defineConfig, devices } from '@playwright/test';
import { targets } from './support/targets';

const specs = { testDir: '.', testMatch: '*.spec.ts', use: { baseURL: targets.hotel } };

export default defineConfig({
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0, // a retry would repeat a real booking or a real model call
  timeout: 120_000,
  forbidOnly: !!process.env['CI'],
  reporter: [['list']],
  outputDir: '../../.cache/prod-smoke',
  projects: [
    { name: 'self', testDir: '.', testMatch: '*.pw.ts' },
    { name: 'chromium', ...specs, use: { ...devices['Desktop Chrome'], ...specs.use } },
    { name: 'firefox', ...specs, use: { ...devices['Desktop Firefox'], ...specs.use } },
    { name: 'webkit', ...specs, use: { ...devices['Desktop Safari'], ...specs.use } },
  ],
});
