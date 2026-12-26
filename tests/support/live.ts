/**
 * What a screen change says aloud, measured in the page (docs/flow.md §14 "Announcement" column, docs/testing.md §6.2).
 * Two spies, both installed before the first goto:
 *   watchLive    every write of non-empty text into a live region (role status, alert or log, aria-live, ss-status);
 *                a screen change must write nothing, because the new h1 takes focus and the screen reader reads it (A/Q28)
 *   watchSpeech  every call to speechSynthesis.speak; speech is off unless the visitor turns it on, and the h1 is never
 *                spoken as well as read by a screen reader (A/AQ8: no double speech)
 * Neither asks what assistive technology is in use, and neither reads page content beyond the text of a live region.
 */
import type { Page } from '@playwright/test';

declare global {
  interface Window {
    __b18Live?: string[];
    __b18Spoken?: number;
  }
}

const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], ss-status';

export interface LiveWatch {
  /** Forget everything written so far (the page boot writes its own status lines). */
  clear(): Promise<void>;
  /** One entry per non-empty write since the last clear: "<tag>#<id>: <text>". */
  writes(): Promise<string[]>;
  /** The non-empty text each live region holds right now (a region inside something `hidden`, like the original page's own, is not on screen and says nothing). */
  holding(): Promise<string[]>;
}

export async function watchLive(page: Page): Promise<LiveWatch> {
  await page.addInitScript((selector) => {
    window.__b18Live = [];
    const seen = (records: MutationRecord[]): void => {
      for (const record of records) {
        const el = record.target instanceof Element ? record.target : record.target.parentElement;
        const region = el?.closest(selector);
        const text = (region?.textContent ?? '').trim();
        if (region && text !== '') window.__b18Live?.push(`${region.tagName.toLowerCase()}${region.id ? `#${region.id}` : ''}: ${text.slice(0, 80)}`);
      }
    };
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(seen).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    });
  }, LIVE);
  return {
    clear: () => page.evaluate(() => void (window.__b18Live = [])),
    // takeRecords() is not needed: the observer callback has run by the time a later evaluate does.
    writes: () => page.evaluate(() => window.__b18Live ?? []),
    holding: () => page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((el) => el.closest('[hidden]') === null).map((el) => (el.textContent ?? '').trim()).filter((t) => t !== ''), LIVE),
  };
}

export interface SpeechWatch {
  /** How often speechSynthesis.speak was called. */
  calls(): Promise<number>;
  /** False where the browser has no speechSynthesis at all (the count is then 0 and says nothing). */
  available(): Promise<boolean>;
}

export async function watchSpeech(page: Page): Promise<SpeechWatch> {
  await page.addInitScript(() => {
    window.__b18Spoken = 0;
    // VERIFY IN BROWSER: SpeechSynthesis.prototype.speak is writable in Chromium, Firefox and WebKit (a spy that cannot be installed leaves the count at 0).
    const proto = typeof SpeechSynthesis === 'undefined' ? undefined : SpeechSynthesis.prototype;
    const real = proto?.speak;
    if (proto && real) {
      proto.speak = function (this: SpeechSynthesis, utterance: SpeechSynthesisUtterance): void {
        window.__b18Spoken = (window.__b18Spoken ?? 0) + 1;
        real.call(this, utterance);
      };
    }
  });
  return {
    calls: () => page.evaluate(() => window.__b18Spoken ?? 0),
    available: () => page.evaluate(() => typeof speechSynthesis !== 'undefined'),
  };
}

declare global {
  interface Window {
    __b18Sound?: string[];
  }
}

export interface AudioWatch {
  /** Every way the page tried to make a sound: "play:<tag>" for a media element, "<name>" for an audio context. */
  made(): Promise<string[]>;
  /** How many audio or video elements the page holds right now. */
  elements(): Promise<number>;
}

/** The audio the page makes, apart from speech (watchSpeech): media playback and Web Audio. Install before the first goto. */
export async function watchAudio(page: Page): Promise<AudioWatch> {
  await page.addInitScript(() => {
    const made: string[] = [];
    window.__b18Sound = made;
    // VERIFY IN BROWSER: HTMLMediaElement.prototype.play and the AudioContext constructor can be wrapped in Chromium, Firefox and WebKit (a spy that cannot be installed leaves the list empty).
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
      made.push(`play:${this.localName}`);
      return play.call(this);
    };
    const globals = window as unknown as Record<string, unknown>;
    for (const name of ['AudioContext', 'webkitAudioContext']) {
      const Real = globals[name] as (new (...args: unknown[]) => unknown) | undefined;
      if (Real === undefined) continue;
      globals[name] = function (...args: unknown[]): unknown {
        made.push(name);
        return new Real(...args);
      };
    }
  });
  return {
    made: () => page.evaluate(() => window.__b18Sound ?? []),
    elements: () => page.evaluate(() => document.querySelectorAll('audio, video').length),
  };
}
