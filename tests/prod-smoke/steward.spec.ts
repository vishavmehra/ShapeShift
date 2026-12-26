/**
 * Steward mode against the deployed (or local) Steward, with the real agents: the visitor asks, the Steward asks for consent to contact the
 * hotel (one card, "Allow"), the hotel answers, and the answer is shown as a "From Seabreeze Hotel" region. Several model calls. The visitor's
 * preset ("lean") is set in the tab's own storage before the page loads, as tests/e2e/steward.spec.ts does; only the preset word leaves the page.
 * The words of the reply are the model's: this checks that the region arrives, not what it says.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ask, openAssistant } from '../support/assistant';
import { startTestSession } from './support/session';
import { targets } from './support/targets';

test.use({ baseURL: targets.steward });
test.skip(targets.local, 'the mock proxy answers with canned text and cannot drive the Steward\'s agents: this spec needs a real model');
test.describe.configure({ timeout: 150_000 });
const PEER_RUN_MS = 120_000; // the Steward asks the directory, the hotel's agents and the model several times
const { prefsKey } = JSON.parse(readFileSync(new URL('../../sites/steward/data/steward.json', import.meta.url), 'utf8')) as { prefsKey: string };

test('steward: ask for a room, allow the contact, the hotel answers in a "From" region', async ({ page }) => {
  await page.addInitScript(([origin, name]) => {
    if (location.origin === origin) sessionStorage.setItem(name as string, JSON.stringify({ preset: 'lean' }));
  }, [targets.steward, prefsKey]);
  await startTestSession(page, targets.steward);
  await openAssistant(page);
  await ask(page, 'Which room can I book at the hotel?');
  const card = page.getByRole('group', { name: /Contact .* on your behalf/ });
  await expect(card).toBeVisible({ timeout: PEER_RUN_MS });
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.getByRole('region', { name: 'From Seabreeze Hotel' })).toBeVisible({ timeout: PEER_RUN_MS });
});
