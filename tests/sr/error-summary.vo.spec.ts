/**
 * SR-4 (docs/testing.md §8.5 item 11; D-129; WCAG 3.3.1, 3.3.3): a refused Continue shows the error summary.
 * The transcript also shows how items 2 and 4 (the hidden "Error:" prefix, aria-invalid with its description) read; a person judges those.
 * Focus goes to its heading and VoiceOver says it once, as a heading; reading on with VO+Right then reads the
 * messages as links (Safari needs tabindex="0" on them). Nothing is typed, so every required question is refused.
 */
import { BUTTON } from '../support/gate';
import { copyTextsMatching, errorSummaryTitle } from './lib/copy';
import { SR_MODES, liveText, openShaped } from './lib/walk';
import { SILENT, hear, readUntil, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

for (const mode of SR_MODES) {
  test(`${mode}: a refused Continue focuses the error summary and VoiceOver announces it once`, async ({ page, voiceOver }) => {
    await openShaped(page, voiceOver, mode);
    const title = errorSummaryTitle();
    const summary = page.getByRole('heading', { level: 2, name: title });

    const refused = await hear(voiceOver, async () => {
      await page.getByRole('button', { name: BUTTON.primary }).click(); // nothing answered
      await expect(summary).toBeFocused(); // focus on the summary heading, not the h1 and not the body
    });
    expect(refused.length, SILENT).toBeGreaterThan(0);
    expect(timesSaid(refused, title), `"${title}" is said once`).toBe(1);
    expect(timesSaid(refused, /heading/), 'it is said as a heading').toBeGreaterThanOrEqual(1);
    expect(await liveText(page), 'the summary is not a live region: nothing else speaks').toEqual([]);

    // Read on: each message is a link to its field (the summary's items are links, in the order of the page).
    const messages = copyTextsMatching(/^error\.[A-Za-z]+\.(required|invalid)$/);
    const readOn = await readUntil(voiceOver, /\blink\b/i);
    const heardMessage = messages.some((message) => timesSaid(readOn, message.replace(/[.!?]+$/, '')) >= 1);
    expect(heardMessage, `the first thing after the heading is a message, read as a link: ${readOn.join(' | ')}`).toBe(true);
    expect(timesSaid(readOn, /\blink\b/), 'a message is read as a link').toBeGreaterThanOrEqual(1);

    await expectTranscript('error-summary', mode, [...refused, '--- read on', ...readOn]);
  });
}
