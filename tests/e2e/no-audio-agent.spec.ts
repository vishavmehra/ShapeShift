/**
 * The "No audio" regression agent (docs/testing.md §9, T-432): a visitor who ignores audio completes the whole booking, in each of the three
 * modes. "Ignores audio" is checked from the product's side: nothing in the booking needs a sound, so nothing makes one. Speech is off by
 * default (CLAUDE.md §12), so the booking must run to its result without one call to speak, without an audio context, without an audio
 * or video element and without a media element started. A sound-only cue, or a step that waits for one, fails here by name.
 * Counts only, never what was said (R6). Chromium only: one engine for an agent; the gate runs the booking in all three.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { driveTo, MODES, openInMode, TITLE, watchModel } from '../support/gate';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine for an agent; the gate runs the booking in all three');
test.describe.configure({ timeout: 180_000 });

interface AudioCounts {
  speak: number;
  audioContext: number;
  played: number;
  mediaElements: number;
}
declare global {
  interface Window {
    __ssAudio: AudioCounts;
  }
}

/** Before any page script: count every way a page can make a sound. */
async function listenForAudio(page: Page): Promise<void> {
  // VERIFY IN BROWSER: speak is on SpeechSynthesis.prototype and play on HTMLMediaElement.prototype in Chromium; a different home would leave the count at zero.
  await page.addInitScript(() => {
    const counts: AudioCounts = { speak: 0, audioContext: 0, played: 0, mediaElements: 0 };
    window.__ssAudio = counts;
    if (typeof SpeechSynthesis !== 'undefined') {
      const speak = SpeechSynthesis.prototype.speak;
      SpeechSynthesis.prototype.speak = function (this: SpeechSynthesis, utterance: SpeechSynthesisUtterance): void {
        counts.speak += 1;
        speak.call(this, utterance);
      };
    }
    if (typeof HTMLMediaElement !== 'undefined') {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
        counts.played += 1;
        return play.call(this);
      };
    }
    const Context = (window as unknown as { AudioContext?: new (...args: unknown[]) => unknown }).AudioContext;
    if (Context !== undefined) {
      Object.defineProperty(window, 'AudioContext', {
        configurable: true,
        value: new Proxy(Context, {
          construct: (target, args, newTarget): object => {
            counts.audioContext += 1;
            return Reflect.construct(target, args, newTarget) as object;
          },
        }),
      });
    }
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element && (n.matches('audio, video') || n.querySelector('audio, video') !== null)) counts.mediaElements += 1;
    }).observe(document, { childList: true, subtree: true });
  });
}

for (const mode of MODES) {
  test(`${mode}: the booking is completed with no sound made or needed`, async ({ page }) => {
    const model = await watchModel(page);
    await listenForAudio(page);
    await openInMode(page, mode);
    const seen = await driveTo(page, 'result');
    expect(seen.length, 'screens passed').toBeGreaterThanOrEqual(3);
    await expect(page.getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible();
    const counts = await page.evaluate(() => window.__ssAudio);
    expect(counts, 'every way to make a sound, counted over the whole booking').toEqual({ speak: 0, audioContext: 0, played: 0, mediaElements: 0 });
    expect(model.calls(), 'a tap made no model call either').toBe(0);
  });
}
