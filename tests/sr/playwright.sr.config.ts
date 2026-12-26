/**
 * Playwright config for the screen-reader checks (docs/testing.md §8). Not part of the root config, so `npm run e2e`
 * never starts VoiceOver. Run from the repository root:
 *
 *   npm run sr                         VoiceOver + Safari/WebKit on a Mac (bash tests/sr/run-on-mac.sh does the setup first)
 *   npm run sr:virtual                 the virtual screen reader in Chromium, any OS (an approximation, not evidence)
 *   SR_UPDATE=1 npm run sr             record the transcripts; only after a person has listened (CLAUDE.md §13.4)
 *
 * The same static server as the e2e suite (tests/support/serve.mjs, ports from tests/support/sites.ts), so a run that
 * already has it up reuses it. One worker: there is one VoiceOver and one speaker.
 */
import { defineConfig, devices } from '@playwright/test';
import { SITE_PORTS, SITE_URLS } from '../support/sites';

const ports = Object.entries(SITE_PORTS).map(([name, port]) => `${name}=${port}`);
const use = { baseURL: SITE_URLS.hotel };

export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: 1,
  timeout: 5 * 60_000, // VoiceOver speaks in real time; a booking read aloud takes minutes
  retries: process.env['CI'] ? 1 : 0, // docs/testing.md §8.2: one retry on a runner flake, a second failure fails the job
  forbidOnly: !!process.env['CI'],
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  outputDir: '../../.cache/sr', // gitignored; the actual transcripts are attached to each test's report here
  webServer: {
    command: `node tests/support/serve.mjs ${ports.join(' ')}`,
    cwd: '../..',
    url: `http://127.0.0.1:${SITE_PORTS.hotel}/`,
    reuseExistingServer: !process.env['CI'],
    timeout: 15_000,
  },
  projects: [
    // VoiceOver reads the window in front, so the browser must be headed. VERIFY IN GUIDEPUP: the project settings its
    // docs give for Playwright WebKit (screenReaderConfig in @guidepup/playwright), and that Playwright's WebKit is read by VoiceOver.
    { name: 'voiceover', testMatch: '*.vo.spec.ts', use: { ...devices['Desktop Safari'], ...use, headless: false } },
    { name: 'virtual', testMatch: 'virtual*.spec.ts', use: { ...devices['Desktop Chrome'], ...use } },
  ],
});
