/**
 * B-131 (T-427): when the Steward stops a request, the visitor is told, in plain words from an engine-owned copy key, outside the
 * runtime's Developer panel. This is the target for the product fix; until it lands these tests are red on purpose (the four
 * stops reach the visitor today only through the Developer panel, spec6-stops.spec.ts).
 *
 * The contract, one key per stop, each in the core copy table (packages/core/src/copy) or the Steward's (sites/steward/copy), en and hi:
 *   stop.denied    the origin is not on the Steward's list; nothing was sent
 *   stop.budget    the same site was already asked for this request, or a limit was reached; it was skipped
 *   stop.invalid   the site's published network is not valid; it was not run
 *   stop.cycle     the site would call back into this request; it was skipped
 * The notice is made from the key alone (no model text, CLAUDE.md §4.2), is on screen once, sits in a live region (so a screen
 * reader says it) and is not the runtime's English wording, which stays in the Developer panel for those who open it.
 */
import { expect, test } from '@playwright/test';
import { stubAgents } from '../support/agents';
import { ask, openAssistant } from '../support/assistant';
import { refuseOutside } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';
import { approve } from '../support/steward';
import { copyOf, finished, front, helpers, STOPS } from '../support/stops';

test.skip(!sitePresent('steward'), 'sites/steward is not in this checkout');
test.use({ baseURL: SITE_URLS.steward });
test.describe.configure({ timeout: 90_000 }); // a peer run is several page loads and model turns

/** The longest run of words in a copy text that holds no placeholder: what is on screen whatever the placeholders become. */
const fixedWords = (text: string): string => text.split(/\{[^}]+\}/).map((part) => part.trim()).sort((a, b) => b.length - a.length)[0] ?? '';

test.describe('each stop has one key in both languages', () => {
  test('the four keys exist, differ from each other, and Hindi is not the English text', () => {
    const english = STOPS.map((stop) => copyOf(stop.key, 'en'));
    STOPS.forEach((stop, i) => {
      expect(english[i], `${stop.key} has English words (core table or Steward table)`).toBeTruthy();
      expect(copyOf(stop.key, 'hi'), `${stop.key} has Hindi words`).toBeTruthy();
      expect(copyOf(stop.key, 'hi'), `${stop.key}: the Hindi is a translation, not a copy of the English`).not.toBe(english[i]);
    });
    expect(new Set(english).size, 'each stop says its own thing').toBe(STOPS.length);
  });
});

test.describe('the visitor is told when a request is stopped', () => {
  for (const stop of STOPS) {
    test(`${stop.id}: the notice is on screen once, in a live region, before the Developer panel is opened`, async ({ page }) => {
      const words = copyOf(stop.key, 'en');
      expect(words, `copy key ${stop.key} exists`).toBeTruthy();
      await stop.drive(page);
      const notice = page.getByText(fixedWords(words ?? ''));
      await expect(notice, 'the notice is on screen, once').toHaveCount(1);
      await expect(notice).toBeVisible();
      expect(
        await notice.evaluate((el) => el.closest('[role="log"], [role="status"], [role="alert"], [aria-live]') !== null),
        'the notice sits in a live region, so a screen reader says it',
      ).toBe(true);
      await expect(page.getByText(stop.runtimeWords).first(), "the runtime's own wording is not what the visitor reads").toBeHidden();
    });
  }

  test('negative control: a request that is not stopped shows none of the four notices', async ({ page }) => {
    await refuseOutside(page);
    await stubAgents(page, [front([{ name: 'seabreeze_hotel' }]), ...helpers()]);
    await openAssistant(page);
    await ask(page, 'Ask the hotel once');
    await approve(page);
    await finished(page);
    for (const stop of STOPS) {
      const words = copyOf(stop.key, 'en');
      if (words !== undefined) await expect(page.getByText(fixedWords(words)), `${stop.id}: no stop, no notice`).toHaveCount(0);
    }
  });
});
