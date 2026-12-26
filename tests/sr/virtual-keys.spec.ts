/**
 * Pillar P4 (docs/design-doc.md §4; T-888), the transcript half: "a screen-reader transcript changes because of our key handling" is the test
 * for broken. The virtual screen reader reads the shaped screen, the keys of browse mode and its modifier chords are pressed with focus on the
 * heading (tests/support/keys.ts), and the screen is read again: the two readings must be the same phrases, and no page script may have
 * prevented a key. The first screen and the review, in lean (the screen-reader mode) and in large-simple. No model call.
 *
 * An approximation, NOT evidence (docs/testing.md §3): it says nothing about VoiceOver, NVDA or JAWS. The part only a real reader answers is
 * the VERIFY IN NVDA / JAWS / VOICEOVER note in packages/core/src/input/keyboard/decide.ts; it stays with the user (manual-test-log.txt).
 */
import { expect, test } from '@playwright/test';
import { driveTo, openInMode, watchModel } from '../support/gate';
import type { Mode } from '../support/gate';
import { keyHits, pressBattery, watchKeys } from '../support/keys';
import { bundleVirtual, installed, listen, NOT_INSTALLED } from './lib/virtual';

test.skip(!installed, NOT_INSTALLED);
test.describe.configure({ timeout: 180_000 });

let script = '';
test.beforeAll(async () => {
  script = await bundleVirtual();
});

for (const mode of ['lean', 'large-simple'] as const satisfies readonly Mode[]) {
  test(`${mode}: the screen reads the same after the keys of someone's own tools are pressed`, async ({ page }) => {
    await page.addInitScript({ content: script });
    await watchKeys(page);
    const model = await watchModel(page);
    await openInMode(page, mode);

    for (const [name, go] of [['first screen', async () => undefined], ['review', () => driveTo(page, 'book')]] as const) {
      await go();
      const before = await listen(page);
      await pressBattery(page);
      const after = await listen(page);
      expect(after.log, `${mode}, ${name}: what is read is the same after the keys`).toEqual(before.log);
      expect(after.afterHeadingJump, `${mode}, ${name}: the heading jump lands on the same words`).toBe(before.afterHeadingJump);
      expect(await keyHits(page), `${mode}, ${name}: no page script prevented a key`).toEqual([]);
    }
    expect(model.calls(), 'no key made a model call').toBe(0);
  });
}
