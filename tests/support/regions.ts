/**
 * Which live regions change on each screen (F11; docs/accessibility.md live regions; MAX_LIVE_REGIONS_PER_SCREEN).
 * One spy, installed before the first goto, armed once the first screen is up. It cuts the walk into epochs, one per h1
 * of the shaped screen, and for each epoch records
 *   chromeAtStart   what the chrome status regions hold when the screen comes up (the rule: nothing)
 *   chromeWrites    text written into a chrome status region during the epoch (the rule: silence)
 *   planWrites      text written into any other live region on the page, one entry per write (distinct regions are counted by the spec)
 * A chrome region is a live region inside ss-personalise-button, ss-voice-control, ss-head-control, ss-preferences or ss-dialog-talk.
 * A write is a change of a region's own text to something not empty; clearing a region says nothing and is not counted. A region
 * inside `[hidden]` (the original page's own) is not on screen and not counted. Nested regions count once, as the outermost.
 * Reads nothing but the text of live regions and the h1 of the shaped screen; asks nothing about assistive technology.
 */
import type { Page } from '@playwright/test';

export const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], ss-status';
export const CHROME = 'ss-personalise-button, ss-voice-control, ss-head-control, ss-preferences, ss-dialog-talk';

export interface RegionEpoch {
  readonly screen: string;
  readonly chromeAtStart: string[];
  readonly chromeWrites: string[];
  readonly planWrites: string[];
}

interface Spy {
  epochs: RegionEpoch[];
  arm(): void;
}

declare global {
  interface Window {
    __b18Regions?: Spy;
  }
}

export interface RegionWatch {
  /** Start measuring from the screen that is up now (the page's boot writes its own lines before this). */
  arm(): Promise<void>;
  /** The epochs so far, the first one being the screen that was up at arm(). */
  epochs(): Promise<RegionEpoch[]>;
  /** The non-empty text of the chrome status regions right now: "<tag>#<id>: <text>". */
  chromeNow(): Promise<string[]>;
}

export async function watchRegions(page: Page): Promise<RegionWatch> {
  await page.addInitScript(({ live, chrome }) => {
    const epochs: RegionEpoch[] = [];
    const known = new WeakMap<Element, string>();
    let armed = false;
    let current: RegionEpoch | undefined;
    const outermost = (el: Element): Element | null => {
      let region = el.closest(live);
      for (let up = region?.parentElement?.closest(live); region && up; up = region.parentElement?.closest(live)) region = up;
      return region;
    };
    const textOf = (el: Element): string => (el.textContent ?? '').trim();
    const label = (el: Element): string => `${el.localName}${el.id ? `#${el.id}` : ''}`;
    const regionsNow = (): Element[] => [...document.querySelectorAll(live)].filter((el) => el.closest('[hidden]') === null && outermost(el) === el);
    const screenNow = (): string => (document.querySelector('#ss-root h1')?.textContent ?? '').trim();
    const startEpoch = (): void => {
      const here = screenNow();
      if (here === '' || current?.screen === here) return; // the h1 is gone for an instant while a screen is redrawn
      current = { screen: here, chromeAtStart: regionsNow().filter((el) => el.closest(chrome) !== null && textOf(el) !== '').map((el) => `${label(el)}: ${textOf(el).slice(0, 80)}`), chromeWrites: [], planWrites: [] };
      epochs.push(current);
    };
    const note = (region: Element): void => {
      if (region.closest('[hidden]') !== null) return;
      const now = textOf(region);
      const before = known.get(region) ?? '';
      known.set(region, now);
      if (now === '' || now === before || current === undefined) return;
      (region.closest(chrome) !== null ? current.chromeWrites : current.planWrites).push(`${label(region)}: ${now.slice(0, 80)}`);
    };
    const seen = (records: MutationRecord[]): void => {
      if (!armed) return;
      startEpoch();
      for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        const host = target === null ? null : outermost(target);
        if (host !== null) note(host);
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const el of [node, ...node.querySelectorAll(live)]) {
            const region = el.matches(live) ? outermost(el) : null;
            if (region !== null) note(region);
          }
        }
      }
    };
    window.__b18Regions = {
      epochs,
      arm: () => {
        for (const region of regionsNow()) known.set(region, textOf(region));
        armed = true;
        startEpoch();
      },
    };
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(seen).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    });
  }, { live: LIVE, chrome: CHROME });
  return {
    arm: () => page.evaluate(() => window.__b18Regions?.arm()),
    // The observer callback has run by the time a later evaluate does, so no takeRecords() is needed.
    epochs: () => page.evaluate(() => structuredClone(window.__b18Regions?.epochs ?? [])),
    chromeNow: () =>
      page.evaluate(
        ({ live, chrome }) =>
          [...document.querySelectorAll(chrome)].flatMap((host) => [...host.querySelectorAll(live)]).map((el) => `${el.localName}${el.id ? `#${el.id}` : ''}: ${(el.textContent ?? '').trim().slice(0, 80)}`).filter((line) => !line.endsWith(': ')),
        { live: LIVE, chrome: CHROME },
      ),
  };
}
