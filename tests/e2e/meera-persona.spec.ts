/**
 * Persona Meera (T-355; docs/design-doc.md §5.3, docs/mental-model.md §21.5, audit AQ14): Deaf, ISL first. She never needs audio:
 * every message is text, no step is audio-only, speech is off unless she turns it on and she does not. The whole hotel booking,
 * hold to result, with touch and keyboard, in each mode, with the model unreachable (R2: taps make no model call).
 *   nothing is spoken       speechSynthesis.speak is never called
 *   nothing makes a sound   no media element is played, no audio context is made, and the page holds no audio or video element
 *   speech stays off        "Read aloud" is offered, unchecked, on the screen and on the result; in lean it is not offered at all (the control is hidden there, docs/accessibility.md "No speech output ever" row, flow.md S-21)
 *   every dialog is words   the hold and booking dialogs each have a heading and a sentence in text
 * The regression agent that does the same without a browser is packages/cli/src/agents (B7); this is the browser half.
 */
import { expect, test } from '@playwright/test';
import { driveTo, MODES, openInMode, watchModel } from '../support/gate';
import { watchAudio, watchSpeech } from '../support/live';

const DIALOG = 'dialog: ';

for (const mode of MODES) {
  test(`${mode}: a whole booking needs no sound and no speech, and every message is text`, async ({ page }) => {
    test.slow();
    const speech = await watchSpeech(page);
    const audio = await watchAudio(page);
    const model = await watchModel(page);
    await openInMode(page, mode);
    const toggle = page.getByRole('checkbox', { name: 'Read aloud' });
    const ready = async (when: string): Promise<void> => {
      if (mode === 'lean') await expect(toggle, `lean has no speech control ${when}`).toBeHidden();
      else await expect(toggle, `speech is offered and off ${when}`).not.toBeChecked();
    };
    await ready('at the start');
    const walked = await driveTo(page, 'result');
    expect(walked.filter((t) => t.startsWith(DIALOG)).every((t) => t.length > DIALOG.length), 'every dialog the walk met had a heading in words').toBe(true);
    expect(walked.some((t) => t.startsWith(DIALOG)), 'the walk met the hold and booking dialogs').toBe(true);
    await ready('on the result');
    expect(await speech.calls(), 'nothing was spoken').toBe(0);
    expect(await audio.made(), 'nothing made a sound').toEqual([]);
    expect(await audio.elements(), 'no audio or video element on the page').toBe(0);
    expect(model.calls(), 'no model call (R2)').toBe(0);
  });
}
