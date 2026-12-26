/**
 * SR-3 (docs/testing.md §8.5 item 12; D-82; S-03): the runtime's confirmation for the irreversible booking is
 * announced when it opens: its heading, the word "dialog" (its role) and the sentence that says what it does
 * (what the page's own aria-describedby points at). "No" is read before "Yes". Closing it with "No" puts focus
 * back on "Book". Nothing is booked in this spec.
 *
 * If the effect is not heard on open, that is the open question of D-82 (aria-describedby on role=dialog or
 * alertdialog): it is a finding to decide on, not a reason to loosen this check.
 */
import type { Page } from '@playwright/test';
import { waitDialogArmed } from '../support/armed';
import { BUTTON, bookNow, DIALOG, driveTo, storeCounts } from '../support/gate';
import { SR_MODES, openShaped } from './lib/walk';
import { SILENT, escapeRe, firstSaid, hear, readUntil, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

/** The sentence the dialog says about its effect: the first paragraph of the body its aria-describedby names. */
async function effectSentence(page: Page): Promise<string> {
  const id = await page.getByRole('dialog').getAttribute('aria-describedby');
  expect(id, 'the dialog names its description with aria-describedby').not.toBeNull();
  return (await page.locator(`[id="${id ?? ''}"] p`).first().innerText()).trim();
}

for (const mode of SR_MODES) {
  test(`${mode}: the booking dialog is announced with its role and its effect, and "No" comes first`, async ({ page, voiceOver }) => {
    await openShaped(page, voiceOver, mode);
    await driveTo(page, 'book');
    const book = page.getByRole('button', { name: BUTTON.book });

    let effect = '';
    let buttons: string[] = [];
    const opened = await hear(voiceOver, async () => {
      const box = await bookNow(page); // Playwright presses "Book" (and answers a teach-back first, in one-step)
      await expect(box.getByRole('heading')).toBeFocused();
      effect = await effectSentence(page);
      buttons = (await box.getByRole('button').allInnerTexts()).map((name) => name.trim());
    });

    expect(opened.length, SILENT).toBeGreaterThan(0);
    expect(effect, 'the dialog says what the action does').not.toBe('');
    expect(timesSaid(opened, DIALOG.book), `"${DIALOG.book}" is said on open`).toBeGreaterThanOrEqual(1);
    expect(timesSaid(opened, /\bdialog\b/), 'its role, "dialog", is said on open').toBeGreaterThanOrEqual(1);
    const effectWords = effect.replace(/[.!?]+$/, ''); // VoiceOver may drop the full stop
    expect(timesSaid(opened, effectWords), `its effect ("${effect}") is said on open (D-82)`).toBeGreaterThanOrEqual(1);

    // Read on: the two buttons, "No" first (the safe choice), nothing is pressed by reading.
    const [no, yes] = buttons;
    expect(buttons.length, 'the dialog has exactly two buttons').toBe(2);
    const readOn = await readUntil(voiceOver, new RegExp(`${escapeRe(yes ?? '')}.*button`, 'i'));
    const first = firstSaid(readOn, no ?? '');
    expect(first, `"${no}" is read`).toBeGreaterThanOrEqual(0);
    expect(first, `"${no}" is read before "${yes}"`).toBeLessThan(firstSaid(readOn, yes ?? ''));
    expect(await storeCounts(page), 'reading the dialog books nothing').toEqual({ holds: 1, bookings: 0 });

    // Closing: focus returns to "Book", and VoiceOver says so.
    const closed = await hear(voiceOver, async () => {
      // Not answerDialog(): reading with VO+Right may have moved focus onto a dialog button, and it expects the heading.
      await waitDialogArmed(page);
      await page.getByRole('dialog').getByRole('button', { name: BUTTON.no }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(book).toBeFocused();
    });
    expect(timesSaid(closed, /\bbook\b/), 'VoiceOver says the Book button when focus returns to it').toBeGreaterThanOrEqual(1);

    await expectTranscript('confirm-dialog', mode, [...opened, '--- read on', ...readOn, '--- closed', ...closed]);
  });
}
