/**
 * SR-5 (flow.md S-30, S-31; testing.md §8.5; T-906): the Steward calls the hotel as a peer while VoiceOver listens. Two moments:
 *   consent  the per-call card ("Contact Seabreeze Hotel on your behalf") is there to be read and offers Allow and Decline, nothing more
 *   peer     the hotel's answer arrives as one "From Seabreeze Hotel" region; focus moves to its h1 and VoiceOver says that heading once
 * The agents are scripted (no model, no key, no network outside the three sites), as in tests/e2e/steward.spec.ts. The page is driven by
 * Playwright; VoiceOver only listens. Transcripts: `consent.steward.txt`, `peer.steward.txt`.
 * Mac only (VoiceOver); everywhere else it is skipped with the reason, never passed.
 */
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import { ask, BOOT_MS, chat } from '../support/assistant';
import { refuseOutside } from '../support/network';
import { SITE_URLS } from '../support/sites';
import { PEER_SCRIPTS } from './lib/peer';
import { SILENT, escapeRe, hear, readUntil, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

const PEER_RUN_MS = 30_000;
const REGION_TITLE = 'Reply from Seabreeze Hotel';
const consentCard = (page: Page) => page.getByRole('group', { name: /Contact .* on your behalf/ });
const region = (page: Page) => page.getByRole('region', { name: 'From Seabreeze Hotel' });

test('consent, then the peer\'s answer: the card can be read through to Allow, and the "From" region\'s h1 is said once', async ({ page, voiceOver }) => {
  await refuseOutside(page);
  const model = await stubAgents(page, PEER_SCRIPTS);
  await page.goto(`${SITE_URLS.steward}/index.html`, { waitUntil: 'networkidle' });
  await expect(chat(page).input).toBeVisible({ timeout: BOOT_MS });
  await voiceOver.navigateToWebContent();

  // The card arrives after a question: what VoiceOver says because of it, then a read from the card to its Allow button.
  const arrived = await hear(voiceOver, async () => {
    await ask(page, 'Which room can I book at the hotel?');
    await expect(consentCard(page)).toBeVisible({ timeout: PEER_RUN_MS });
  });
  expect(arrived.length, `${SILENT} (the consent card arriving)`).toBeGreaterThan(0);
  await expect(consentCard(page).getByRole('button', { name: /always/i }), 'no "Always allow": every call is asked again').toHaveCount(0);
  const toAllow = await readUntil(voiceOver, /Allow/i);
  expect(toAllow.some((phrase) => /Allow/i.test(phrase)), 'the Allow button can be reached by reading on').toBe(true);
  await expectTranscript('consent', 'steward', [...arrived, '--- read on to Allow', ...toAllow]);

  // Allow: the hotel is asked, and its answer is shown in the visitor's form with focus on the region's h1.
  const peer = await hear(voiceOver, async () => {
    await consentCard(page).getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(region(page)).toBeVisible({ timeout: PEER_RUN_MS });
    await expect(region(page).getByRole('heading', { level: 1 })).toBeFocused();
  });
  expect(peer.length, `${SILENT} (the peer's answer arriving)`).toBeGreaterThan(0);
  expect(timesSaid(peer, new RegExp(escapeRe(REGION_TITLE))), `"${REGION_TITLE}" said once on arrival`).toBe(1);
  expect(model.unmatchedOffers(), 'turns from an agent the test did not script').toEqual([]);
  await expectTranscript('peer', 'steward', peer);
});
