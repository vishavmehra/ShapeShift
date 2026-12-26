/**
 * SR-1 (docs/testing.md §8.5 item 9; flow.md §14): on every screen change focus moves to the new h1 and
 * VoiceOver says that heading once. No live region says it a second time. Site mode on the hotel, in lean
 * ("Standard") and large-simple, from the first screen to the hold.
 */
import { expectFocusOnScreenHeading } from '../support/focus';
import { TITLE } from '../support/gate';
import { SR_MODES, openShaped, walkTo } from './lib/walk';
import { SILENT, escapeRe, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

for (const mode of SR_MODES) {
  test(`${mode}: each new screen puts focus on its h1 and VoiceOver says it once`, async ({ page, voiceOver }) => {
    const screens = await walkTo(page, voiceOver, await openShaped(page, voiceOver, mode), TITLE.hold);
    expect(screens.length, 'the walk should pass several screens before the hold').toBeGreaterThan(2);

    for (const { title, phrases, live } of screens) {
      expect(phrases.length, `${SILENT} (screen "${title}")`).toBeGreaterThan(0);
      expect(timesSaid(phrases, new RegExp(escapeRe(title))), `"${title}" said once on arrival`).toBe(1);
      expect(live, `no live region holds text on the screen "${title}"`).toEqual([]);
    }
    await expectFocusOnScreenHeading(page); // focus is still on the last h1: nothing moved it

    await expectTranscript('screen-change', mode, screens.flatMap(({ title, phrases }) => [`--- ${title}`, ...phrases]));
  });
}
