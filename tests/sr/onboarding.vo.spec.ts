/**
 * SR-0b (flow.md S-01, S-50 to S-52; testing.md §8.5; T-906): "Personalise this site" with VoiceOver listening. Each step of onboarding
 * puts focus on its h1 and VoiceOver says that heading once; no live region repeats it. Then "My settings" and "Forget me" are read the
 * same way. The page is driven by Playwright; VoiceOver only listens. Lean and large-simple, as in the other SR specs.
 * Mac only (VoiceOver); everywhere else it is skipped with the reason, never passed. Transcripts: `onboarding.<mode>.txt`.
 */
import type { Locator, Page } from '@playwright/test';
import { controllerState, launcher, onboarding, openHotel, preferences, STRIP, stripButton } from '../support/personalise';
import { SR_MODES } from './lib/walk';
import { SILENT, escapeRe, hear, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';
import type { VoiceOver } from './lib/vo';

skipUnlessVoiceOver();

interface Step { readonly title: string; readonly phrases: string[] }

/** Press `button`, wait for `heading` to have focus, and report what VoiceOver said because of it. */
async function press(page: Page, vo: VoiceOver, button: Locator, heading: Locator, title: string): Promise<Step> {
  const phrases = await hear(vo, async () => {
    await button.click();
    await expect(heading).toBeFocused();
  });
  expect(phrases.length, `${SILENT} (screen "${title}")`).toBeGreaterThan(0);
  expect(timesSaid(phrases, new RegExp(escapeRe(title))), `"${title}" said once on arrival`).toBe(1);
  expect(await page.locator('[role="status"], [role="alert"], [aria-live]').allTextContents().then((t) => t.filter((x) => x.trim() !== '')), `no live region holds text after "${title}"`).toEqual([]);
  return { title, phrases };
}

const lines = (steps: readonly Step[]): string[] => steps.flatMap(({ title, phrases }) => [`--- ${title}`, ...phrases]);

for (const mode of SR_MODES) {
  test(`${mode}: each onboarding step puts focus on its h1 and VoiceOver says it once; the strip, My settings and Forget me read the same way`, async ({ page, voiceOver }) => {
    await openHotel(page);
    await voiceOver.navigateToWebContent();
    const steps: Step[] = [];
    const dialog = onboarding(page);
    const head = (name: string): Locator => dialog.getByRole('heading', { name });

    steps.push(await press(page, voiceOver, launcher(page), head('Which is easier for you?'), 'Which is easier for you?'));
    if (mode === 'lean') await dialog.getByRole('button', { name: /^Standard/ }).click();
    else {
      await dialog.getByRole('button', { name: /^Large and simple/ }).click();
      await dialog.getByRole('button', { name: /^Large and simple/ }).click();
    }
    await expect(head('Check how you tap')).toBeFocused();
    steps.push(await press(page, voiceOver, dialog.getByRole('button', { name: 'Skip' }), head('Check your settings'), 'Check your settings'));
    const phrases = await hear(voiceOver, async () => {
      await dialog.getByRole('button', { name: 'Use these settings' }).click();
      await expect(page.locator('#ss-root').getByRole('heading', { level: 1 })).toBeFocused({ timeout: 20_000 });
    });
    expect(phrases.length, `${SILENT} (the first shaped screen)`).toBeGreaterThan(0);
    steps.push({ title: 'first shaped screen', phrases });
    expect(await controllerState(page)).toBe('active');

    const settings = preferences(page);
    steps.push(await press(page, voiceOver, stripButton(page, STRIP.settings), settings.getByRole('heading', { name: 'My settings' }), 'My settings'));
    steps.push(await press(page, voiceOver, settings.getByRole('button', { name: 'Forget me' }), settings.getByRole('heading', { name: 'Delete your settings?' }), 'Delete your settings?'));
    // "No, keep them": nothing is deleted and the dialog's own button gets focus back.
    const kept = await hear(voiceOver, async () => {
      await settings.getByRole('button', { name: 'No, keep them' }).click();
      await expect(settings.getByRole('button', { name: 'Forget me' })).toBeFocused();
    });
    steps.push({ title: 'No, keep them', phrases: kept });
    expect(timesSaid(kept, 'Forget me'), 'focus returns to Forget me, which is said once').toBe(1);
    await settings.getByRole('button', { name: 'Done' }).click();

    await expectTranscript('onboarding', mode, lines(steps));
  });
}
