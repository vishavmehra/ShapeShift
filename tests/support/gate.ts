/**
 * Support for the gate specs (tests/e2e/gate.spec.ts, gate-reconcile.spec.ts): one full hotel booking
 * in each mode, driven only through what a visitor sees (docs/flow.md S-10..S-13), with the model
 * unreachable. The flow is the hotel's shapeshift-flows.json: dates, nights, guests, search, policies,
 * choose a room, room details, HOLD (write), QUOTE (read), guest details, review, BOOK (irreversible),
 * result. The words are the copy tables that exist today (sites/hotel/copy/en.json,
 * packages/core/src/copy/en.json). The specs are test.fixme until G6 lands; what G3 and G6 still have
 * to fix (the chooser, the widgets) sits in the tables at the top so one edit settles it.
 *
 * The driver is a loop, not a fixed script: it reads the screen's h1, runs the step that matches, and
 * waits for the next screen. So lean (several fields to a screen) and one-step (one question to a
 * screen, with a teach-back) use the same code. Every new screen is checked: h1 focused (flow.md §14)
 * and axe clean. Large-simple uses the plain-words variants of the same keys.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { expectAxeClean } from './a11y';
import { waitDialogArmed } from './armed';
import { BOOT_MS } from './assistant';
import { expectFocusOnScreenHeading } from './focus';
import { GUEST, STAY, TODAY } from './hotel';

export const MODES = ['lean', 'large-simple', 'one-step'] as const;
export type Mode = (typeof MODES)[number];

// ---- the mode chooser on the hotel's home page ---------------------------------------------------
// Chosen by data-shaped-mode, the stable hook (D-139): the buttons' names come from the core copy and may be reworded
// ("Standard", "Large and simple", "One step at a time"). This is the one place a test locates by an attribute.
export const chooserButton = (page: Page, mode: Mode): Locator => page.locator(`[data-shaped-mode="${mode}"]`);
/** The page that holds the shaped booking (index.html, or the page G3 adds). */
export const START_PATH = 'index.html';

// ---- the screens, by heading (plain-words variants are the large-simple mode) ---------------------
export const TITLE = {
  dates: /^(When do you arrive\?|Your arrival day|Your stay)$/, // lean asks dates, nights and guests on one screen, "Your stay" (D-156)
  nights: /^(How many nights\?|Number of nights)$/,
  guests: /^(How many guests\?|Number of guests)$/,
  rooms: /(rooms? (is|are) free|free rooms?)$/i,
  room: /^Garden room$/,
  hold: /^(Hold your room|Garden room)$/, // the room's own screen holds it: its h1 is the room name
  details: /^(Your details|Your full name|Your name|Your email)$/,
  review: /^Check your booking$/,
  booked: /^Room booked/,
} as const;
export const BUTTON = {
  back: /^Back$/, // core copy action.back.label
  primary: /^(Next|Continue|Show (free )?rooms|Check your booking)$/i,
  choose: /^Choose Garden room$/,
  room: /^Garden room,/, // lean lists the rooms as radios: "Garden room, ₹4,200.00 a night, sleeps up to 2"
  hold: /^Hold this room$/,
  book: /^Book (this room|Garden room)$/,
  yes: /^(Hold the room|Yes, book it|Yes, book)$/,
  no: /^(Don't hold|No, go back|No)$/,
} as const;
export const DIALOG = { hold: 'Hold this room?', book: 'Book this room?' } as const;
export const TEACHBACK = /how many nights/i; // one-step: asked before the booking dialog (flow.md S-12)
export const CHECKING = /Checking whether this went through/;
export const NOT_THROUGH = /It did not go through\./;
export const STILL_UNKNOWN = /We could not check\. Please contact the site\./;

/** The worked example (docs/content.md §6.3): Garden room, 2 nights, 2 guests. Prices come from quote_stay. */
export const QUOTE = { roomCost: '₹8,400', cleaningFee: '₹600', total: '₹9,000', term: /Non-refundable/i } as const;

const STORE_KEY = 'seabreeze.demo.v1'; // the hotel's demo store: holds and bookings, never names
/** Time the visitor must wait before the first and second reconcile reads (flow.md S-13; thresholds.ts). */
export const RECONCILE_FIRST_MS = 3_000;
export const RECONCILE_SECOND_MS = 15_000;
/** The model proxy and anything under it. A booking makes no request to it at all (the gate, docs/testing.md). */
const MODEL_PREFIX = '/llm/';

/**
 * Counts requests to /llm/* from now on, and refuses them, so a stray model call cannot reach a proxy.
 * Call before the first goto: the whole booking is covered, boot included.
 */
export async function watchModel(page: Page): Promise<{ calls: () => number; paths: () => string[] }> {
  const paths: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith(MODEL_PREFIX)) paths.push(pathname);
  });
  await page.route(`**${MODEL_PREFIX}**`, (route) => route.abort());
  return { calls: () => paths.length, paths: () => paths };
}

/** Open the hotel with today set, choose a mode, and return once the first shaped screen is up. */
export async function openInMode(page: Page, mode: Mode, { clock = true }: { clock?: boolean } = {}): Promise<void> {
  // install(), not setFixedTime(): the reconcile waits (3 s, 15 s) need time to move.
  // VERIFY IN WEBKIT: with Playwright's fake clock installed the sandbox's live audit fails there and no shaped screen is shown
  // ("Screen refused: INVARIANT compile.invariants.I5 ... live audit failed"); without it the first screen is up in about 3 s
  // (repro: scratchpad/integration/b9/webkit-audit.txt). The gate never moves time, so WebKit runs on the machine's own clock.
  // `clock: false` for a test of the User Timing API: Playwright's fake clock replaces performance.mark and measure with empty stubs.
  if (clock && page.context().browser()?.browserType().name() !== 'webkit') await page.clock.install({ time: new Date(TODAY) });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await chooserButton(page, mode).click();
  // The shaped screen's own h1, not the page's ("Seabreeze Hotel" is visible before the screen is up, B-112).
  // The engine, its data files and the first audit load on this tap: slow in Firefox and WebKit under load (BOOT_MS, as for the chat).
  await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: BOOT_MS });
}

export const storeCounts = (page: Page): Promise<{ holds: number; bookings: number }> =>
  page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key) ?? '{"holds":{},"bookings":{}}') as { holds: object; bookings: object };
    return { holds: Object.keys(state.holds).length, bookings: Object.keys(state.bookings).length };
  }, STORE_KEY);

/** The shaped surface, `<main id="ss-root">`. The page's own booking form is still on the page, outside it, with its own "Nights" select. */
export const surface = (page: Page): Locator => page.locator('#ss-root');
const screenOf = surface;

/** A control of the shaped screen by its label, whatever the widget: a text or number box, a select, or a radio in a named group. */
async function answer(page: Page, label: RegExp, value: string): Promise<boolean> {
  const screen = screenOf(page);
  const box = screen.getByLabel(label).and(screen.locator('input, select, textarea')); // not a stepper's "Decrease How many nights?" button
  if ((await box.count()) > 0) {
    const first = box.first();
    if ((await first.evaluate((el) => el.tagName)) === 'SELECT') await first.selectOption({ label: value });
    else await first.fill(value);
    return true;
  }
  const radio = screen.getByRole('radiogroup', { name: label }).getByRole('radio', { name: value, exact: true });
  if ((await radio.count()) > 0) {
    await radio.check();
    return true;
  }
  return false;
}

/** Answer every question on the screen that this visit knows. Day, month and year are three selects. */
export async function fillVisible(page: Page, checkIn: string = STAY.checkIn, guests: string = STAY.guests): Promise<void> {
  const day = new Date(`${checkIn}T00:00:00`);
  await answer(page, /^Day$/, String(day.getDate()));
  await answer(page, /^Month$/, day.toLocaleString('en-IN', { month: 'long' }));
  await answer(page, /^Year$/, String(day.getFullYear()));
  await answer(page, /nights/i, STAY.nights);
  await answer(page, /guests/i, guests); // one guest: all four rooms are free and "More rooms (1)" shows in large-simple (T-737)
  await answer(page, /(full )?name/i, GUEST.name);
  await answer(page, /email/i, GUEST.email);
}

/** The shaped screen's h1, scoped to #ss-root so the page's own h1 never counts. */
const heading = (page: Page): Locator => surface(page).getByRole('heading', { level: 1 });
const part = (page: Page): Locator => surface(page).getByText(/^Part \d+ of \d+$/);

/** What identifies the screen: its h1, and "Part n of m" when a step is split. */
async function screenKey(page: Page): Promise<string> {
  // A screen is replaced as it is read (slow engines, a busy machine): a read that fails is "no screen right now", never an error, so a poll keeps going.
  try {
    const title = (await heading(page).first().textContent({ timeout: KEY_READ_MS })) ?? '';
    const n = (await part(page).count()) > 0 ? ((await part(page).first().textContent({ timeout: KEY_READ_MS })) ?? '') : '';
    return `${title.trim()}|${n.trim()}`;
  } catch {
    return '|';
  }
}

/** Checks every screen gets: its h1 has focus (flow.md §14) and axe finds nothing (docs/testing.md). */
async function checkScreen(page: Page, title: string): Promise<void> {
  await expectFocusOnScreenHeading(page);
  await expectAxeClean(page, `gate: ${title}`);
}

/** Press one button of the one open dialog. The dialog's heading, not "Yes", has focus when it opens. */
export async function answerDialog(page: Page, button: RegExp): Promise<string> {
  const box = page.getByRole('dialog');
  await expect(box).toBeVisible();
  await expect(box.getByRole('heading')).toBeFocused();
  const title = ((await box.getByRole('heading').textContent()) ?? '').trim();
  await waitDialogArmed(page); // the buttons ignore presses for DIALOG_ARM_MS (NEW-16)
  await box.getByRole('button', { name: button }).click();
  await expect(box).toBeHidden({ timeout: SCREEN_WAIT_MS }); // it closes when the runtime has taken the answer: slow on a busy machine
  return title;
}

/**
 * Press "Book" on the review. In one-step mode a teach-back question comes first (S-12): answer it
 * correctly. Returns the booking dialog, open, for the caller to read and answer.
 */
export async function bookNow(page: Page): Promise<Locator> {
  await answer(page, TEACHBACK, STAY.nights); // asked on the review itself, if at all
  await surface(page).getByRole('button', { name: BUTTON.book }).click();
  const box = page.getByRole('dialog');
  const asked = screenOf(page).getByLabel(TEACHBACK).or(screenOf(page).getByRole('radiogroup', { name: TEACHBACK }));
  await expect(box.or(asked).first()).toBeVisible();
  if (!(await box.isVisible())) {
    await answer(page, TEACHBACK, STAY.nights); // or as a screen of its own, after "Book"
    await surface(page).getByRole('button', { name: BUTTON.primary }).click();
    await expect(box).toBeVisible();
  }
  return box;
}

/** After a hold the details are asked: on a screen of their own, or (lean) on the room's own screen, under the hold's end time. */
async function holdSettled(page: Page): Promise<void> {
  const next = surface(page).getByRole('heading', { level: 1, name: TITLE.details });
  const nameBox = surface(page).getByRole('textbox', { name: /(full )?name/i });
  await expect(next.or(nameBox).first()).toBeVisible({ timeout: SCREEN_WAIT_MS }); // the quote is read and the next screen audited live first
}

/** For a failure message: the status line, the open dialogs and the first words of the screen. Never a typed value. */
async function whereAmI(page: Page): Promise<string> {
  const status = await surface(page).getByRole('status').first().textContent({ timeout: 1_000 }).catch(() => 'n/a');
  const screen = await surface(page).first().innerText({ timeout: 1_000 }).catch(() => 'n/a');
  const h1s = await surface(page).evaluate((root) => Array.from(root.querySelectorAll('h1')).map((h) => `${h.textContent?.trim() ?? ''}${h.checkVisibility() ? '' : ' (hidden)'}`).join(' | '));
  return `[h1 in #ss-root: ${h1s}; status: ${(status ?? '').trim()}; dialogs: ${await page.getByRole('dialog').count()}; screen: ${screen.replace(/\s+/g, ' ').slice(0, 160)}]`;
}

/** How long a screen may take to give way to the next. A live audit of the result screen took over 20 s with three workers (the screen was there a moment later), so this is a slow, not a stuck, screen: the cost is measured by tests/perf. */
/** How long one read of the screen's heading may take before it counts as "no screen right now". */
const KEY_READ_MS = 2_000;
const SCREEN_WAIT_MS = 45_000;

export type Phase = 'hold' | 'details' | 'review' | 'book' | 'result';

/**
 * Run the booking from the first screen to `phase`. 'details' stops on the first guest-details screen, nothing typed.
 * 'hold' stops on the hold screen with "Hold this room"
 * not yet pressed; 'book' stops on the review with Book not yet pressed; 'result' presses both and
 * answers each dialog yes. Returns the h1 of every screen in order (a split step lists once), with
 * "dialog: <heading>" where a dialog was answered.
 * `resume`: the screen already up was checked by an earlier call and the visitor has since acted on it (a room picked in lean keeps focus on
 * its radio, D-145b), so its heading's focus is not asked again; every screen after it is checked as always.
 */
export async function driveTo(page: Page, phase: Phase, resume = false): Promise<string[]> {
  const seen: string[] = [];
  let last = resume ? await screenKey(page) : '';
  if (resume) seen.push(last.split('|')[0] ?? '');
  for (let guard = 0; guard < 40; guard += 1) {
    await expect(heading(page).first()).toBeVisible();
    const key = await screenKey(page);
    if (key === '|') continue; // the screen was replaced as it was read (the result drawn over the review on slow WebKit): read it again
    const title = key.split('|')[0] ?? '';
    if (key !== last) {
      if (!seen.includes(title)) seen.push(title);
      await checkScreen(page, key);
      last = key;
    }
    if (TITLE.booked.test(title)) return seen;
    if (phase === 'details' && TITLE.details.test(title)) return seen;
    if (phase === 'review' && TITLE.review.test(title)) return seen; // the first part, when the review is split
    // Which step this is comes from what is on it, not from its title (titles are copy and change). The room step has a list of rooms to
    // pick from (lean: radios on the same screen as the Hold button; the others: one "Choose <room>" button each, then the room's own screen).
    const radios = surface(page).getByRole('radio', { name: BUTTON.room });
    const chooseButtons = surface(page).getByRole('button', { name: BUTTON.choose });
    const holdButton = surface(page).getByRole('button', { name: BUTTON.hold });
    if ((await radios.count()) > 0 && !(await radios.isChecked())) await radios.check();
    if ((await holdButton.count()) > 0) {
      if (phase === 'hold') return seen;
      await holdButton.click();
      seen.push(`dialog: ${await answerDialog(page, BUTTON.yes)}`);
      await holdSettled(page); // the quote is then read, model-free, and the details screen follows
      last = '';
      continue;
    } else if ((await surface(page).getByRole('button', { name: BUTTON.yes }).count()) > 0) {
      // one-step: "Hold this room?" is a screen of its own (design-doc §28) and its answer is a button on it, not a dialog
      if (phase === 'hold') return seen;
      await surface(page).getByRole('button', { name: BUTTON.yes }).click();
      await holdSettled(page);
      last = '';
      continue;
    } else if ((await radios.count()) > 0) {
      await surface(page).getByRole('button', { name: BUTTON.primary }).click();
    } else if ((await chooseButtons.count()) > 0) {
      await chooseButtons.click();
    } else if (TITLE.review.test(title)) {
      if ((await surface(page).getByRole('button', { name: BUTTON.book }).count()) === 0) {
        // large-simple and one-step split the review ("Part 1 of 2"): Book is on a later part, so press Next. Mid-booking (Book answered, the result
        // not yet drawn; slow WebKit) the review has neither: nothing is pressed and the wait below runs until the screen moves on.
        const next = surface(page).getByRole('button', { name: BUTTON.primary });
        if ((await next.count()) > 0) await next.click();
      } else {
        if (phase === 'book') return seen;
        const box = await bookNow(page);
        await expect(box.getByText(QUOTE.total)).toBeVisible(); // the dialog shows the quoted total (I8)
        seen.push(`dialog: ${await answerDialog(page, BUTTON.yes)}`);
      }
    } else {
      await fillVisible(page);
      await surface(page).getByRole('button', { name: BUTTON.primary }).click();
    }
    const moved = await expect.poll(() => screenKey(page), { timeout: SCREEN_WAIT_MS }).not.toBe(key).then(() => true, () => false);
    if (!moved) throw new Error(`the screen "${title}" never moved on after ${SCREEN_WAIT_MS} ms ${await whereAmI(page)}`);
  }
  throw new Error(`gate: no result screen after 40 screens; saw ${seen.join(' > ')}`);
}

/**
 * From the first review screen, press Next through every part ("Part n of m": large-simple and one-step split the
 * review) until Book is there, and return the visible text of all the parts together. Leaves the Book screen open.
 */
export async function readReview(page: Page): Promise<string> {
  const texts: string[] = [];
  for (let guard = 0; guard < 10; guard += 1) {
    texts.push(await surface(page).innerText());
    if ((await surface(page).getByRole('button', { name: BUTTON.book }).count()) > 0) return texts.join('\n');
    const key = await screenKey(page);
    await surface(page).getByRole('button', { name: BUTTON.primary }).click();
    await expect.poll(() => screenKey(page), { message: `the review part "${key}" never moved on`, timeout: SCREEN_WAIT_MS }).not.toBe(key);
  }
  throw new Error('gate: the review has no Book button after 10 parts');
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

