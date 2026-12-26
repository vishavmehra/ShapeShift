/**
 * One driver for the hotel's shaped booking (docs/flow.md S-10 to S-13), shared by tests/fault and
 * tests/regression. It reads the screen's h1, does what that screen asks, and waits for the next one, so lean,
 * large-simple and one-step use the same code (the same loop as tests/support/gate.ts, kept here so that a change to
 * the e2e helpers cannot move a fault or a baseline). Everything is located by role and accessible name; the one
 * exception is the mode chooser, which has a stable data hook (D-139).
 *
 * The clock is installed, not frozen: time flows by itself, and a test moves it with `page.clock.runFor` where
 * the product waits (the 3 s and 15 s reconcile reads, the runtime's 180 s action timeout, the hold timer).
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { waitDialogArmed } from '../../support/armed';
import { installToday, isWebkit } from '../../support/clock';
import { GUEST, STAY, TODAY } from '../../support/hotel';
import { COPY, TITLE } from './copy';

export { GUEST, STAY, TODAY };
export const MODES = ['lean', 'large-simple', 'one-step'] as const;
export type Mode = (typeof MODES)[number];
/** The hotel's demo store: holds and bookings (sites/hotel/backend/stores.js). It is the backend of these tests. */
export const STORE_KEY = 'seabreeze.demo.v1';

export const screenOf = (page: Page): Locator => page.locator('[data-ss-screen]');
/** The shaped screen's h1. The page's own h1 stays visible until the first shaped screen is committed, so it is not enough to wait for "an h1". */
export const h1Of = (page: Page): Locator => screenOf(page).getByRole('heading', { level: 1 });

/** Open the hotel with today pinned, pick a mode, and return once its first screen is up. `frozen`: the clock does not tick at all (the regression baselines). */
export async function openInMode(page: Page, mode: Mode, opts: { frozen?: boolean } = {}): Promise<void> {
  await installToday(page); // not in WebKit: its fake clock slows the live audit (I5)
  if (opts.frozen === true && !isWebkit(page)) await page.clock.setFixedTime(new Date(TODAY)); // Date.now() never moves (timers still run): every stored time is the same on every run
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator(`[data-shaped-mode="${mode}"]`).click();
  await expect(h1Of(page)).toBeVisible();
}

/** Requests to the model proxy from now on (R2: a tap never makes one). Call before the first goto. */
export function watchModel(page: Page): { paths: () => string[] } {
  const paths: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/llm/')) paths.push(`${request.method()} ${pathname}`);
  });
  return { paths: () => paths };
}

export interface Store {
  holds: Record<string, unknown>;
  bookings: Record<string, unknown>;
}
/** What the hotel's backend recorded: the ids of every hold and every booking. */
export const readStore = (page: Page): Promise<Store> =>
  page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Store>;
    return { holds: state.holds ?? {}, bookings: state.bookings ?? {} };
  }, STORE_KEY);
export const counts = async (page: Page): Promise<{ holds: number; bookings: number }> => {
  const s = await readStore(page);
  return { holds: Object.keys(s.holds).length, bookings: Object.keys(s.bookings).length };
};

/**
 * One screen's identity: its h1, and "Part n of m" when a step is split by the viewport. One page.evaluate, not locators: a
 * locator waits for its element, and a poll that waits inside a screen swap can stall for the whole poll timeout.
 */
export const screenKey = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const screen = document.querySelector('[data-ss-screen]');
    const part = Array.from(screen?.querySelectorAll('p') ?? []).find((p) => /^Part \d+ of \d+$/.test(p.textContent?.trim() ?? ''));
    return `${screen?.querySelector('h1')?.textContent?.trim() ?? ''}|${part?.textContent?.trim() ?? ''}`;
  });

/** What the screen says is wrong: the error summary's items, or ''. Used in failure messages. */
const problemText = async (page: Page): Promise<string> =>
  (await page.getByRole('heading', { level: 2, name: COPY.problemHeading }).count()) > 0
    ? ((await screenOf(page).innerText()).split('\n').slice(0, 6).join(' / '))
    : '';

/** For a failure message: the status line, the open dialogs and the first words of the screen. Never a typed value. */
const whereAmI = async (page: Page): Promise<string> =>
  `[status: ${(await statusOf(page).first().textContent({ timeout: 1_000 }).catch(() => 'n/a'))?.trim() ?? ''}; dialogs: ${await page.getByRole('dialog').count()}; screen: ${(await screenOf(page).first().innerText({ timeout: 1_000 }).catch(() => 'n/a')).replace(/\s+/g, ' ').slice(0, 160)}]`;

/** Answer every question on the screen that this visit knows. Day, month and year are three selects. */
export async function fillVisible(page: Page): Promise<void> {
  const screen = screenOf(page);
  const day = new Date(`${STAY.checkIn}T00:00:00`);
  const pick = async (name: RegExp, label: string): Promise<void> => {
    const select = screen.getByRole('combobox', { name });
    if ((await select.count()) > 0) await select.selectOption({ label });
  };
  await pick(/^Day$/, String(day.getDate()));
  await pick(/^Month$/, day.toLocaleString('en-IN', { month: 'long' }));
  await pick(/^Year$/, String(day.getFullYear()));
  const fill = async (role: 'spinbutton' | 'textbox', name: RegExp, value: string): Promise<void> => {
    const box = screen.getByRole(role, { name });
    if ((await box.count()) > 0) await box.first().fill(value);
  };
  await fill('spinbutton', /nights/i, STAY.nights);
  await fill('spinbutton', /guests/i, STAY.guests);
  await fill('textbox', /name/i, GUEST.name);
  await fill('textbox', /email/i, GUEST.email);
}

/** The dialog's buttons ignore presses in the first DIALOG_ARM_MS after it opens (NEW-16): wait until they answer. */
export const dialogArmed = waitDialogArmed;

/** How long a dialog may take to close once answered: it closes when the runtime has taken the answer, which is slow on a busy machine. */
const DIALOG_CLOSE_MS = 20_000;

/** The one dialog: its heading has focus, not "Yes" (flow.md §14). Returns the heading's words. */
export async function answerDialog(
  page: Page, button: RegExp, { headingFocused = true, onText }: { headingFocused?: boolean; onText?: (text: string) => void } = {},
): Promise<string> {
  const box = page.getByRole('dialog');
  await expect(box).toBeVisible();
  if (headingFocused) await expect(box.getByRole('heading')).toBeFocused(); // a stray second tap on the open dialog may move it: only F-04 turns this off
  const title = ((await box.getByRole('heading').textContent()) ?? '').trim();
  onText?.((await box.innerText()).replace(/\s+/g, ' ').trim());
  await dialogArmed(page);
  await box.getByRole('button', { name: button }).click();
  await expect(box).toBeHidden({ timeout: DIALOG_CLOSE_MS });
  return title;
}

/** After a press on "Book": the teach-back question, if the mode asks one (one-step does), is answered; then the confirmation dialog is up (S-12). Nothing to do when the dialog is already there. */
export async function answerTeachBack(page: Page): Promise<void> {
  const screen = screenOf(page);
  const box = page.getByRole('dialog');
  const asked = screen.getByRole('spinbutton', { name: COPY.teachBack }).or(screen.getByRole('radiogroup', { name: COPY.teachBack }));
  await expect(box.or(asked).first()).toBeVisible();
  if (await box.isVisible()) return;
  const spin = screen.getByRole('spinbutton', { name: COPY.teachBack });
  if ((await spin.count()) > 0) await spin.fill(STAY.nights);
  else await screen.getByRole('radio', { name: STAY.nights, exact: true }).check();
  await screen.getByRole('button', { name: COPY.primary }).click();
  await expect(box).toBeVisible();
}

/** "Book" on the review. A teach-back question, if the mode asks one, is answered first (S-12). */
export async function pressBook(page: Page): Promise<Locator> {
  await screenOf(page).getByRole('button', { name: COPY.book }).click();
  await answerTeachBack(page);
  return page.getByRole('dialog');
}

export type Phase = 'hold' | 'details' | 'book' | 'result';

/**
 * Run the booking from the first screen to `phase`: 'hold' stops on the room with "Hold this room" not pressed,
 * 'details' on the first guest-details state (its own screen, or in lean the room page once held: step guest_details), 'book' on the review's last page with "Book" not pressed, 'result'
 * answers both dialogs yes. `onScreen` runs once per new screen (h1 is up), and with `again` true when the same screen asks
 * again after a press (lean's room page, once the room is held, D-156); `onDialog` gets each dialog's words as it opens. Returns
 * every h1 in order, and "dialog: <heading>" where a dialog was answered.
 */
export async function driveTo(
  page: Page, phase: Phase, onScreen?: (key: string, again?: boolean) => Promise<void>, onDialog?: (text: string) => void,
  { moveTimeoutMs = 30_000 }: { moveTimeoutMs?: number } = {},
): Promise<string[]> {
  const seen: string[] = [];
  const screen = screenOf(page);
  let last = '';
  let lastStep = '';
  for (let guard = 0; guard < 40; guard += 1) {
    await expect(h1Of(page).first()).toBeVisible();
    const key = await screenKey(page);
    const title = key.split('|')[0] ?? '';
    const step = (await screen.first().getAttribute('data-ss-step')) ?? '';
    if (key !== last) {
      if (!seen.includes(title)) seen.push(title);
      await onScreen?.(key);
      last = key;
    } else if (step !== lastStep) await onScreen?.(key, true); // the same h1, another step: lean's room page after the hold
    lastStep = step;
    if (TITLE.booked.test(title)) return seen;
    if (phase === 'details' && (TITLE.details.test(title) || step === 'guest_details')) return seen;
    // The hold button of a screen with no list of rooms: the room's details (large-simple) or the hold screen after them (one-step, "Hold this room?" asked alone).
    if ((await screen.getByRole('button', { name: COPY.hold }).count()) > 0 && (await screen.getByRole('radio', { name: COPY.roomRadio }).count()) === 0) {
      if (phase === 'hold') return seen;
      await screen.getByRole('button', { name: COPY.hold }).click();
      seen.push(`dialog: ${await answerDialog(page, COPY.yesHold, onDialog ? { onText: onDialog } : {})}`);
    } else if (TITLE.review.test(title) && (await screen.getByRole('button', { name: COPY.book }).count()) > 0) {
      if (phase === 'book') return seen;
      await pressBook(page);
      seen.push(`dialog: ${await answerDialog(page, COPY.yesBook, onDialog ? { onText: onDialog } : {})}`);
    } else if ((await screen.getByRole('button', { name: COPY.hold }).count()) > 0 && (await screen.getByRole('radio', { name: COPY.roomRadio }).count()) > 0) {
      // lean's room page (D-156): the list and one button that holds the chosen room; the same page then asks for the guest
      await screen.getByRole('radio', { name: COPY.roomRadio }).first().check();
      if (phase === 'hold') return seen;
      await screen.getByRole('button', { name: COPY.hold }).click();
      seen.push(`dialog: ${await answerDialog(page, COPY.yesHold, onDialog ? { onText: onDialog } : {})}`);
      await expect(screen.getByRole('button', { name: COPY.hold })).toHaveCount(0, { timeout: moveTimeoutMs });
      continue;
    } else if ((await screen.getByRole('button', { name: COPY.chooseRoom }).count()) > 0) {
      await screen.getByRole('button', { name: COPY.chooseRoom }).click(); // cards: pressing one chooses it
    } else if ((await screen.getByRole('button', { name: COPY.yesHold }).count()) > 0) {
      // one-step: "Hold this room?" is a screen of its own (design-doc §28) and its answer is a button on it, not a dialog
      if (phase === 'hold') return seen;
      await screen.getByRole('button', { name: COPY.yesHold }).click();
      await expectGuestDetails(page);
      continue;
    } else {
      await fillVisible(page);
      const radio = screen.getByRole('radio', { name: COPY.roomRadio });
      if ((await radio.count()) > 0) await radio.first().check(); // lean: a list of rows, then Continue
      // Mid-booking (Book answered, the result not yet drawn; slow WebKit) the screen has no Continue: nothing is pressed and the wait below
      // runs until the screen moves on, then fails with where it is (a click here would wait out the whole test timeout instead).
      const primary = screen.getByRole('button', { name: COPY.primary });
      if ((await primary.count()) > 0) await primary.click();
    }
    const waitStart = Date.now();
    const seenNow: string[] = [];
    const moved = await expect.poll(async () => { const k = await screenKey(page); seenNow.push(k); return k; }, { timeout: moveTimeoutMs }).not.toBe(key).then(() => true, () => false);
    if (!moved) throw new Error(`driveTo: the screen "${key}" never moved on. ${await problemText(page)} ${await whereAmI(page)} waited ${Date.now() - waitStart} ms, ${seenNow.length} samples, last "${seenNow.at(-1) ?? 'none'}"`.trim());
  }
  throw new Error(`driveTo: no result screen after 40 screens; saw ${seen.join(' > ')}`);
}

/** The hotel's actions declare no `timeoutMs`, so the runtime's own default ends a call that never answers (runtime/actions.js:97, pin 59efd72). Proven by f01. */
export const RUNTIME_ACTION_TIMEOUT_MS = 180_000;

/** The shaped screen's one status line (`ss-status`, role="status"): where "Working on it", "Checking" and the verdicts go. */
export const statusOf = (page: Page): Locator => screenOf(page).getByRole('status');

/** Focus is somewhere in the shaped screen or in an open dialog, never lost to the page body (flow.md §14). Names no control. */
export async function expectFocusKept(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[data-ss-screen], dialog') != null), { message: 'focus fell out of the shaped screen' })
    .toBe(true);
}

/** Press "Book" and answer the dialog yes. Returns the dialog's heading. */
export async function bookAndConfirm(page: Page): Promise<string> {
  await pressBook(page);
  return answerDialog(page, COPY.yesBook);
}

/**
 * LEAN-ROOMS (fixed: shell/intents.ts now carries the radio choice of an ss-choice-list on Continue). Kept as a switch so a
 * regression of that fix is one flag away from a visible, documented failure: set true and known-bugs.spec.ts expects the
 * failure again, lean fault cases are fixme'd and the lean regression runs stop at the rooms screen.
 */
export const LEAN_ROOMS_BUG = false;
/** Call first in a test that must go past the rooms screen: lean waits for the fix, the other modes run. */
export function waitsOnLeanRooms(mode: Mode): void {
  test.fixme(mode === 'lean' && LEAN_ROOMS_BUG, 'lean cannot pass the rooms screen (known-bugs.spec.ts, LEAN_ROOMS_BUG)');
}

/** The rooms are on offer: a list of rows (lean's room page) or the cards (the other modes). Titles change between designs, the controls do not. */
export async function expectRoomList(page: Page): Promise<void> {
  const screen = screenOf(page);
  await expect(screen.getByRole('radio', { name: COPY.roomRadio }).or(screen.getByRole('button', { name: COPY.chooseRoom })).first()).toBeVisible();
}

/** The guest details are asked: on a screen of their own, or (lean, D-156) on the room's own screen under the hold's end time. */
export async function expectGuestDetails(page: Page): Promise<void> {
  const nameBox = screenOf(page).getByRole('textbox', { name: /(full )?name/i });
  await expect(h1Of(page).filter({ hasText: TITLE.details }).or(nameBox).first()).toBeVisible();
}

/** Press "Hold this room", answer its dialog, and wait for the guest details: the quote is read and the flow moves on. */
export async function holdRoom(page: Page, opts: { headingFocused?: boolean; twice?: boolean } = {}): Promise<void> {
  const hold = screenOf(page).getByRole('button', { name: COPY.hold });
  await (opts.twice === true ? hold.dblclick() : hold.click());
  await answerDialog(page, COPY.yesHold, opts.headingFocused === undefined ? {} : { headingFocused: opts.headingFocused });
  await expectGuestDetails(page);
}
