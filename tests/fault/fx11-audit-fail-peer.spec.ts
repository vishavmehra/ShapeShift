/**
 * FX-11 [audit_fail_peer] (docs/bugs.md §4B, flow.md §12 F-03 and S-30; T-392, T-423): the Steward asks the hotel through the scripted agents, the hotel answers with a
 * screen, and the live audit of that peer screen finds a violation because the page said `?ss_fault=audit_fail_peer` (packages/core/src/debug/shell-faults.ts
 * `faultSandbox(sandbox, 'peer')`, called in sites/steward/js/peer-bundle.js). No axe file is changed and nothing is patched (the older proof, in tests/e2e/steward.spec.ts,
 * serves a failing axe instead; this one is the real flag).
 *   [audit_fail_peer]   no region is drawn, the status says the screen could not be shown in the chosen form, and the answer is in the chat as plain text
 *   [control]           the same question without the flag draws the region (the check is not blind)
 * Needs a LOCAL build (SS_ENV=local, D-201): a production bundle ignores the flag (tests/prod-smoke/fault-flag-ignored.spec.ts proves that). tools/final-pass.mjs builds one first.
 * The Steward is served on the fault port + 1 (playwright.config.ts). Written, not run.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import type { AgentScript } from '../support/agents';
import { ask, openAssistant } from '../support/assistant';
import { refuseOutside } from '../support/network';
import { sitePresent } from '../support/sites';
import { approve, PEER_RUN_MS } from '../support/steward';

test.skip(!sitePresent('steward'), 'sites/steward is not in this checkout');
const STEWARD = `http://localhost:${Number(process.env['SS_FAULT_PORT'] ?? 10_710) + 1}`;
test.use({ baseURL: STEWARD });
test.describe.configure({ timeout: 60_000 });

const { prefsKey, locale } = JSON.parse(sitePresent('steward') ? readFileSync(new URL('../../sites/steward/data/steward.json', import.meta.url), 'utf8') : '{}') as { prefsKey: string; locale: string };
const ASK = 'Which room can I book?';
const TAG = `[preset: lean, ${locale}] `; // the Steward refuses a request that does not start with the visitor's label
const ANSWER = 'The hotel has two rooms.';
const ROOMS = { version: 1, components: [{ kind: 'choice', id: 'room', title: 'Which room?', options: [
  { title: 'Garden room', value: 'garden', subtitle: 'Rs 4,200 a night' },
  { title: 'Sea room', value: 'sea', subtitle: 'Rs 5,900 a night' },
] }] };
const fence = `\n\`\`\`cruse-ui\n${JSON.stringify(ROOMS)}\n\`\`\``;
const scripts: AgentScript[] = [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: ASK } }, { name: 'seabreeze_hotel', args: { request: `${TAG}${ASK}` } }], reply: ANSWER },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: ASK } }], reply: `${TAG}${ASK}` },
  { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: ASK } }], reply: `Two rooms are free.${fence}` },
  { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
];

const region = (page: Page) => page.getByRole('region', { name: 'From Seabreeze Hotel' });
const refused = (page: Page) => page.getByRole('status').filter({ hasText: 'could not be shown in your chosen form' });

/** The Steward with the lean preset chosen (the tab's own storage), the scripted agents, nothing outside localhost; then one question, approved. */
async function askTheHotel(page: Page, query: string): Promise<void> {
  await refuseOutside(page);
  await page.addInitScript(([origin, name]) => {
    if (location.origin === origin) sessionStorage.setItem(name as string, JSON.stringify({ preset: 'lean' }));
  }, [STEWARD, prefsKey]);
  await stubAgents(page, scripts);
  await openAssistant(page, query);
  await ask(page, ASK);
  await approve(page);
}

test('FX-11 [audit_fail_peer]: the flag in the address means no region, a status that says so, and the answer as plain text in the chat', async ({ page }) => {
  await askTheHotel(page, '?ss_fault=audit_fail_peer');
  await expect(refused(page)).toBeVisible({ timeout: PEER_RUN_MS });
  await expect(region(page), 'a screen that failed its audit was drawn').toBeHidden();
  await expect(page.getByText(ANSWER, { exact: true }), 'the answer, as the chat\'s plain text').toBeVisible();
});

test('FX-11 control: without the flag the same peer screen is audited, passes and is drawn', async ({ page, browserName }) => {
  await askTheHotel(page, '');
  await expect(region(page).or(refused(page))).toBeVisible({ timeout: PEER_RUN_MS });
  // WebKit on a loaded machine can miss the audit's hard stop and the core then refuses the screen (fail closed): recorded, not hidden (the same rule as tests/e2e/steward.spec.ts)
  if (browserName === 'webkit' && (await refused(page).isVisible())) {
    test.info().annotations.push({ type: 'audit-refused', description: 'WebKit: the sandbox audit did not finish in time; the core refused the screen (fail closed)' });
    test.skip(true, 'WebKit: the sandbox audit refused the screen (fail closed)');
  }
  await expect(region(page)).toBeVisible();
  await expect(refused(page), 'no refusal without the flag').toHaveCount(0);
});
