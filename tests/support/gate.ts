/**
 * Support for the gate specs (tests/e2e/gate.spec.ts, gate-reconcile.spec.ts): one full hotel booking
 * in each mode, driven only through what a visitor sees (docs/flow.md S-10..S-13), with the model
 * unreachable. Everything here is written against flow.md and the copy tables that exist today; the
 * pieces that depend on screens not built yet (the mode chooser, exact field widgets) sit in the
 * tables at the top so one edit settles them. The specs are test.fixme until G3, G6 and G7 land.
 *
 * The driver is a loop, not a fixed script: it reads the screen's h1, runs the step that matches, and
 * waits for the next screen. So lean (several fields to a screen) and one-step (one question to a
 * screen) use the same code. Every new screen is checked: h1 focused (flow.md §14) and axe clean.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { MODEL_PATH } from './assistant';
import { expectAxeClean } from './a11y';
import { expectFocusOnScreenHeading } from './focus';
import { GUEST, STAY, TODAY } from './hotel';

export const MODES = ['lean', 'large-simple', 'one-step'] as const;
export type Mode = (typeof MODES)[number];

// ---- settle when G3 (the mode chooser) lands ---------------------------------------------------
/** How the visitor picks a mode on the hotel's home page: a radio per mode in one group. */
export const CHOOSER = { group: /how .* (look|show)|display|mode/i, option: { lean: /lean|simple list/i, 'large-simple': /large/i, 'one-step': /one step/i } } as const;
/** The name of the page that holds the shaped booking (index.html, or the page G3 adds). */
export const START_PATH = 'index.html';

// ---- the screens, by heading (hotel copy: sites/hotel/copy/en.json; core: packages/core/src/copy) ----
export const TITLE = {
  dates: /^(When do you arrive\?|Your arrival day)$/,
  nights: /^(How many nights\?|Number of nights)$/,
  guests: /^(How many guests\?|Number of guests)$/,
  rooms: /(rooms? (is|are) free|free rooms?)$/i,
  room: /^Garden room$/,
  details: /^(Your details|Your full name|Your name|Your email)$/,
  review: /^(Check everything|Check your booking)$/,
  booked: /^Booked/,
} as const;
export const BUTTON = {
  primary: /^(Next|Continue|Show (free )?rooms)$/i,
  hold: /^Hold (this|your) room/i,
  book: /^Book\b/i,
  yes: /^Yes, (hold it|hold|book it|book|go ahead)$/,
  no: /^(No, go back|No|Not now|Don't hold)$/,
} as const;
export const CHECKING = /Checking whether this went through/;
export const NOT_THROUGH = /It did not go through\./;
export const STILL_UNKNOWN = /We could not check\. Please contact the site\./;

const STORE_KEY = 'seabreeze.demo.v1'; // the hotel's demo store: holds and bookings, never names
/** Time the visitor must wait before the first and second reconcile reads (flow.md S-13; thresholds.ts). */
export const RECONCILE_FIRST_MS = 3_000;
export const RECONCILE_SECOND_MS = 15_000;

/** Counts requests to the model proxy. A booking must make none (docs/testing.md gate). */
export function watchModel(page: Page): { calls: () => number } {
  let calls = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith(MODEL_PATH.replace(/\/chat\/completions$/, ''))) calls += 1;
  });
  return { calls: () => calls };
}

/** Open the hotel with today fixed, choose a mode, and return once the first shaped screen is up. */
export async function openInMode(page: Page, mode: Mode): Promise<void> {
  // install(), not setFixedTime(): the reconcile waits (3 s, 15 s) need time to move.
  await page.clock.install({ time: new Date(TODAY) });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  const group = page.getByRole('radiogroup', { name: CHOOSER.group });
  await group.getByRole('radio', { name: CHOOSER.option[mode] }).check();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

export const storeCounts = (page: Page): Promise<{ holds: number; bookings: number }> =>
  page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key) ?? '{"holds":{},"bookings":{}}') as { holds: object; bookings: object };
    return { holds: Object.keys(state.holds).length, bookings: Object.keys(state.bookings).length };
  }, STORE_KEY);

/** A control by its label, whatever the widget: a text or number box, a select, or a radio in a named group. */
async function answer(page: Page, label: RegExp, value: string): Promise<boolean> {
  const box = page.getByLabel(label);
  if ((await box.count()) > 0) {
    const first = box.first();
    if ((await first.evaluate((el) => el.tagName)) === 'SELECT') await first.selectOption({ label: value });
    else await first.fill(value);
    return true;
  }
  const radio = page.getByRole('radiogroup', { name: label }).getByRole('radio', { name: value, exact: true });
  if ((await radio.count()) > 0) {
    await radio.check();
    return true;
  }
  return false;
}

/** Answer every question on the screen that this visit knows. Day, month and year are three selects. */
export async function fillVisible(page: Page): Promise<void> {
  const day = new Date(`${STAY.checkIn}T00:00:00`);
  const month = day.toLocaleString('en-IN', { month: 'long' });
  await answer(page, /^Day$/, String(day.getDate()));
  await answer(page, /^Month$/, month);
  await answer(page, /^Year$/, String(day.getFullYear()));
  await answer(page, /nights/i, STAY.nights);
  await answer(page, /guests/i, STAY.guests);
  await answer(page, /(full )?name/i, GUEST.name);
  await answer(page, /email/i, GUEST.email);
}

const heading = (page: Page): Locator => page.getByRole('heading', { level: 1 });
const part = (page: Page): Locator => page.getByText(/^Part \d+ of \d+$/);

/** What identifies the screen: its h1, and "Part n of m" when a step is split. */
async function screenKey(page: Page): Promise<string> {
  const title = (await heading(page).first().textContent()) ?? '';
  const n = (await part(page).count()) > 0 ? ((await part(page).first().textContent()) ?? '') : '';
  return `${title.trim()}|${n.trim()}`;
}

/** Checks every screen gets: its h1 has focus (flow.md §14) and axe finds nothing (docs/testing.md). */
async function checkScreen(page: Page, title: string): Promise<void> {
  await expectFocusOnScreenHeading(page);
  await expectAxeClean(page, `gate: ${title}`);
}

/** Press the one dialog's button, and check the dialog heading had focus (not "Yes") when it opened. */
export async function answerDialog(page: Page, button: RegExp): Promise<void> {
  const box = page.getByRole('dialog');
  await expect(box).toBeVisible();
  await expect(box.getByRole('heading')).toBeFocused();
  await box.getByRole('button', { name: button }).click();
  await expect(box).toBeHidden();
}

export type Phase = 'hold' | 'book' | 'result';

/**
 * Run the booking from the first screen to `phase`. 'hold' stops on the room page with the Hold button
 * not yet pressed; 'book' stops on the review with Book not yet pressed; 'result' presses both
 * and answers each dialog Yes. Returns every screen's h1 in order (a split step lists once).
 */
export async function driveTo(page: Page, phase: Phase): Promise<string[]> {
  const seen: string[] = [];
  let last = '';
  for (let guard = 0; guard < 40; guard += 1) {
    await expect(heading(page).first()).toBeVisible();
    const key = await screenKey(page);
    const title = key.split('|')[0] ?? '';
    if (key !== last) {
      if (!seen.includes(title)) seen.push(title);
      await checkScreen(page, key);
      last = key;
    }
    if (TITLE.booked.test(title)) return seen;
    if (TITLE.room.test(title)) {
      if (phase === 'hold') return seen;
      await page.getByRole('button', { name: BUTTON.hold }).click();
      await answerDialog(page, BUTTON.yes);
    } else if (TITLE.review.test(title)) {
      if (phase === 'book') return seen;
      await page.getByRole('button', { name: BUTTON.book }).click();
      await answerDialog(page, BUTTON.yes);
    } else if (TITLE.rooms.test(title)) {
      await page.getByRole('button', { name: /Garden/ }).first().click(); // a card's own button names the room
    } else {
      await fillVisible(page);
      await page.getByRole('button', { name: BUTTON.primary }).click();
    }
    await expect.poll(() => screenKey(page), { message: `the screen "${title}" never moved on` }).not.toBe(key);
  }
  throw new Error(`gate: no result screen after 40 screens; saw ${seen.join(' > ')}`);
}

/**
 * Fault injection at the hotel's store (the demo backend keeps holds and bookings in localStorage).
 * The booking write is the first save whose state has a booking in it.
 *  committed      the booking is saved, then the call fails: the runtime says status "unknown", find_booking finds it
 *  not-committed  the call fails before the save: unknown, and find_booking finds nothing
 *  unreadable     as not-committed, and the store cannot be read afterwards, so the check itself fails
 */
export async function loseTheAnswer(page: Page, mode: 'committed' | 'not-committed' | 'unreadable'): Promise<void> {
  await page.addInitScript(
    ({ key, how }) => {
      const save = Storage.prototype.setItem;
      const load = Storage.prototype.getItem;
      let failed = false;
      Storage.prototype.setItem = function (this: Storage, k: string, v: string): void {
        const booking = k === key && !failed && /"bookings":\{"[^"]+"/.test(v);
        if (booking && how !== 'committed') {
          failed = true;
          throw new Error('simulated: the call failed before the booking was saved');
        }
        save.call(this, k, v);
        if (booking) {
          failed = true;
          throw new Error('simulated: the answer was lost after the booking was saved');
        }
      };
      Storage.prototype.getItem = function (this: Storage, k: string): string | null {
        if (failed && how === 'unreadable' && k === key) throw new Error('simulated: the store cannot be read');
        return load.call(this, k);
      };
    },
    { key: STORE_KEY, how: mode },
  );
}
