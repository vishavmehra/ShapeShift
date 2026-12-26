/**
 * SR-5 (flow.md S-54; D-109, D-145; WCAG 2.2.1 Timing Adjustable): the hold-expiry warning is one assertive
 * alert (role="alert") and VoiceOver says it once. It is not a screen change, so focus does not move. The clock
 * is the page's own (page.clock.install in openShaped, then fastForward): no real waiting for ten minutes.
 */
import { HOLD_DURATION_MS, HOLD_WARNING_MS } from '../../packages/core/src/config/thresholds';
import { expectFocusOnScreenHeading } from '../support/focus';
import { driveTo } from '../support/gate';
import { copyPattern } from './lib/copy';
import { SR_MODES, openShaped } from './lib/walk';
import { SILENT, hear, timesSaid } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

/** The warning is due when HOLD_WARNING_MS of the hold are left (thresholds.ts; tests/e2e/hold-watch.spec.ts). */
const DUE_AFTER_MS = HOLD_DURATION_MS - HOLD_WARNING_MS;
const BEFORE_WARNING_MS = DUE_AFTER_MS / 2; // half way to the warning: nothing yet
const INTO_WARNING_MS = DUE_AFTER_MS / 2 + 1_000; // a second past it (the page's clock has also run a few seconds since the hold)
const AFTER_WARNING_MS = HOLD_WARNING_MS / 4; // well before the end of the hold

for (const mode of SR_MODES) {
  test(`${mode}: the hold warning is an alert that VoiceOver says once, and focus stays put`, async ({ page, voiceOver }) => {
    await openShaped(page, voiceOver, mode);
    await driveTo(page, 'details'); // the hold is made (its dialog answered) and the guest-details screen is up
    const region = page.locator('[data-ss-alert]'); // the one alert region, just before the render root (D-145c)
    const warning = copyPattern('hold.warning'); // "Your room is held for ⟦N1⟧ more minutes. Choose More time to keep it."

    // The region exists and is empty before the warning (a live region made with its text already in it is not reliably announced).
    await expect(region).toHaveAttribute('role', 'alert');
    await expect(region).toHaveText('');
    await page.evaluate(() => {
      const writes: string[] = [];
      (window as unknown as { __alertWrites: string[] }).__alertWrites = writes;
      const region = document.querySelector('[data-ss-alert]');
      if (region !== null) new MutationObserver(() => writes.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
    });

    const early = await hear(voiceOver, async () => {
      await page.clock.fastForward(BEFORE_WARNING_MS);
      await expect(region).toHaveText('');
    });
    expect(timesSaid(early, warning), 'the warning is not said before it is due').toBe(0);

    const warned = await hear(voiceOver, async () => {
      await page.clock.fastForward(INTO_WARNING_MS);
      await expect(page.getByRole('alert').filter({ hasText: warning })).toHaveCount(1);
    });
    expect(warned.length, SILENT).toBeGreaterThan(0);
    expect(timesSaid(warned, warning), 'VoiceOver says the warning once').toBe(1);

    const later = await hear(voiceOver, async () => {
      await page.clock.runFor(AFTER_WARNING_MS); // the clock ticks on; nothing is said again
    });
    expect(timesSaid(later, warning), 'and not again').toBe(0);

    const writes = await page.evaluate(() => (window as unknown as { __alertWrites: string[] }).__alertWrites);
    expect(writes, 'the page wrote the alert once').toHaveLength(1);
    await expectFocusOnScreenHeading(page); // a warning is not a new screen: focus stayed on the h1

    await expectTranscript('hold-alert', mode, [...early, '--- warning', ...warned, '--- later', ...later]);
  });
}
