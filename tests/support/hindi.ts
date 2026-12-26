/**
 * Support for the Hindi specs on the real hotel (tests/e2e/hindi-persona.spec.ts, hindi-lang-spans.spec.ts).
 *
 * The visitor is "Ramesh": Hindi first, a hand tremor, Large and simple (docs/design-doc.md §3). He uses the
 * keyboard: Tab to reach a control, Enter or Space to press it.
 *
 * WHY THE PAGE IS REWRITTEN IN FLIGHT. The hotel's chooser (sites/hotel/js/shaped.js) calls startShaped() with
 * no `locale`, so the hotel always starts in its own language and has no way to ask for Hindi yet (the hook is
 * written in scratchpad/integration/b11/shell-hook.txt, section I). startShaped() already takes `locale` and
 * loads sites/hotel/copy/hi.json beside shapeshift/hi.json. This file serves shaped.js with `locale: "hi-IN"`
 * added to that one call, so everything else (engine bundle, tables, flow, audit, ports, dialogs) is the real
 * thing. When the site has its own way to choose Hindi, change startHindi() and nothing else.
 *
 * The words come from the Hindi tables themselves (hi()), so a rewording there does not break a spec; the
 * shapes (which control, which order) come from the flow.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { waitDialogArmed } from './armed';
import { chooserButton, surface } from './gate';
import type { Mode } from './gate';
import { GUEST, STAY, TODAY } from './hotel';

const read = (path: string): Record<string, { text: string }> =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, { text: string }>;
/** The Hindi tables the hotel loads for hi-IN, merged as the site merges them (core, then the site's own). */
export const TABLE: Readonly<Record<string, { text: string }>> = {
  ...read('../../packages/core/src/copy/hi.json'),
  ...read('../../sites/hotel/copy/hi.json'),
};
/** The Hindi text of a key (tokens left as they are). */
export const hi = (key: string): string => {
  const entry = TABLE[key];
  if (entry === undefined) throw new Error(`no Hindi row ${key}`);
  return entry.text;
};
/** A text as an exact-match pattern, tokens such as ⟦P1⟧ standing for any run of text. */
export const exactly = (text: string): RegExp =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/⟦[NDPT]\d+⟧/g, '.+')}$`, 'u');

const LOCALE = 'hi-IN';
const CALL = 'const boot = await startShaped({';

/** How long the first screen may take: the engine, its data files and the first live audit load on that one press, slow with three engines on one machine. */
const FIRST_SCREEN_MS = 90_000;
/** The shell's own notes when it gives up on a screen (rule names and paths only, never content): the reason a booking fell back to the page. */
const GIVE_UP = /Shaped screens stopped|Screen refused|Audit found|Shaped booking could not start/;

/**
 * Opens the hotel, asks for Hindi (see the file header), and returns once the first shaped screen is up.
 * Returns a reader for the shell's notes about a refused screen, for a failure message.
 */
export async function startHindi(page: Page, mode: Mode): Promise<() => string> {
  const notes: string[] = [];
  page.on('console', (message) => {
    if (GIVE_UP.test(message.text())) notes.push(message.text().slice(0, 300));
  });
  await page.route('**/js/shaped.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(CALL)) throw new Error('sites/hotel/js/shaped.js no longer has the startShaped call this spec rewrites: update startHindi()');
    await route.fulfill({ response, body: source.replace(CALL, `${CALL} locale: "${LOCALE}",`) });
  });
  await page.clock.install({ time: new Date(TODAY) }); // install(), not setFixedTime(): the reconcile waits need time to move
  await page.goto('index.html', { waitUntil: 'networkidle' });
  // The chooser is in the page's own language; it is reached and pressed by keyboard as well.
  await press(page, chooserButton(page, mode));
  const readNotes = (): string => notes.join(' / ') || 'none';
  await orExplain(readNotes, 'the first screen', () => expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: FIRST_SCREEN_MS }));
  return readNotes;
}

/** Runs a step; when it fails, says what the shell reported about a refused screen (read at failure time, not when the step started). */
export async function orExplain<T>(notes: () => string, what: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw new Error(`${what}; shell notes: ${notes()}\n${error instanceof Error ? error.message : String(error)}`);
  }
}

const TAB_LIMIT = 80;
/** How many Tab presses it takes to put focus on `target`, pressing Tab until it is there. Throws when it never is. */
export async function tabTo(page: Page, target: Locator): Promise<number> {
  const one = target.first();
  for (let presses = 0; presses <= TAB_LIMIT; presses += 1) {
    if (await one.evaluate((el) => el === document.activeElement).catch(() => false)) return presses;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${String(target)} in ${TAB_LIMIT} presses (focus is on ${await focusName(page)})`);
}

/** Tab to a control and press it with Enter (a button, a link). */
export async function press(page: Page, target: Locator): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press('Enter');
}

/** Tab to a text box and type into it. */
export async function typeInto(page: Page, box: Locator, text: string): Promise<void> {
  await tabTo(page, box);
  await page.keyboard.type(text);
}

/** Tab to a drop-down and choose its option by name. The choice is set with selectOption: engines differ on arrow keys in a closed select. */
export async function choose(page: Page, select: Locator, option: string): Promise<void> {
  await tabTo(page, select);
  await select.selectOption({ label: option });
}

/** For a failure message: what has focus, by tag and the start of its text, never a typed value. */
export const focusName = (page: Page): Promise<string> =>
  page.evaluate(() => `${document.activeElement?.tagName ?? 'none'} "${(document.activeElement?.textContent ?? '').trim().slice(0, 30)}"`);

/** The one open dialog: its heading has focus; press its button by keyboard; it closes. Returns the heading and the language that applies to it. */
export async function answerByKeys(page: Page, button: RegExp): Promise<{ title: string; lang: string }> {
  const box = page.getByRole('dialog');
  await expect(box).toBeVisible();
  await expect(box.getByRole('heading')).toBeFocused();
  const title = ((await box.getByRole('heading').textContent()) ?? '').trim();
  const lang = await box.evaluate((el) => el.closest('[lang]')?.getAttribute('lang') ?? ''); // the language a reader's voice follows
  await waitDialogArmed(page);
  await press(page, box.getByRole('button', { name: button }));
  await expect(box).toBeHidden();
  return { title, lang };
}

/** What a reader of the shaped screen sees: its text. */
export const screenText = (page: Page): Promise<string> => surface(page).innerText();

/** The button that moves a step on: "Continue", "Next", "Show rooms" or "Check your booking", in Hindi. */
export const PRIMARY = new RegExp(
  `^(${['action.continue.label', 'action.next.label', 'action.search.label.plain', 'action.review.label'].map((k) => hi(k)).join('|')})$`,
  'u',
);
/** The room the persona books: a name the site's data gives, in English (no copy table can translate it). */
export const ROOM_NAME = 'Garden room';

/** The room's "Choose" button on the list of rooms. */
export const CHOOSE = exactly(hi('action.room.choose.label').replace('⟦P1⟧', ROOM_NAME));

const MONTH = new Date(`${STAY.checkIn}T00:00:00`).toLocaleString('hi-IN', { month: 'long' });
const STEPPER_TRIES = 6;

/**
 * Answers whatever questions the screen has that this visit knows, each reached with Tab: the arrival day (three
 * drop-downs), the nights and the guests (steppers), the name and the email. Large and simple asks them on
 * several screens (the stay, then the guests), so the same call serves every one of them. On the screen with
 * the date it also proves the catalog's own words follow the screen's language (T-628): the labels and the month
 * names are Hindi, not the English defaults.
 */
export async function fillVisible(page: Page): Promise<void> {
  const screen = surface(page);
  const day = new Date(`${STAY.checkIn}T00:00:00`);
  if ((await screen.locator('select').count()) > 0) {
    for (const key of ['field.date.day', 'field.date.month', 'field.date.year']) {
      await expect(screen.getByLabel(hi(key), { exact: true })).toBeVisible();
    }
    const months = await screen.locator('select[name$="month"] option').allTextContents();
    expect(months, 'the month names come from the Hindi table').toContain(MONTH);
    expect(months).not.toContain('March');
    await choose(page, screen.getByLabel(hi('field.date.day'), { exact: true }), String(day.getDate()));
    await choose(page, screen.getByLabel(hi('field.date.month'), { exact: true }), MONTH);
    await choose(page, screen.getByLabel(hi('field.date.year'), { exact: true }), String(day.getFullYear()));
  }
  const more = screen.getByRole('button', { name: exactly(hi('field.stepper.increase.label')) });
  for (const [name, want] of [['nights', STAY.nights], ['guests', STAY.guests]] as const) {
    const box = screen.locator(`input[name="${name}"]`);
    if ((await box.count()) === 0) continue;
    // One "increase" button per stepper, in the order of the number boxes.
    const at = await screen.locator('input[type="number"]').evaluateAll((els, n) => els.findIndex((el) => el.getAttribute('name') === n), name);
    for (let tries = 0; tries < STEPPER_TRIES && Number(await box.inputValue()) < Number(want); tries += 1) await press(page, more.nth(at));
    await expect(box).toHaveValue(want);
  }
  const boxes = screen.getByRole('textbox'); // the name and the email are on one screen
  for (let i = 0; i < (await boxes.count()); i += 1) {
    const box = boxes.nth(i);
    await typeInto(page, box, (await box.getAttribute('type')) === 'email' ? GUEST.email : GUEST.name);
  }
}

/** From the first screen to the list of rooms: answer what is asked, press the step's button, until the Garden room is offered. */
export async function toRooms(page: Page): Promise<void> {
  const screen = surface(page);
  for (let screens = 0; screens < 6 && (await screen.getByRole('button', { name: CHOOSE }).count()) === 0; screens += 1) {
    const before = await screen.getByRole('heading', { level: 1 }).first().textContent();
    await fillVisible(page);
    await press(page, screen.getByRole('button', { name: PRIMARY }));
    await expect(screen.getByRole('heading', { level: 1 }).first()).not.toHaveText(before ?? '', { timeout: 45_000 });
  }
  await expect(screen.getByRole('button', { name: CHOOSE })).toBeVisible();
}

/** What a reader who knows only Devanagari and digits can make of a screen (docs/testing.md §9, "Hindi-only reader"). */
export interface ReaderView {
  /** The h1 as it is. */
  readonly rawHeading: string;
  /** The h1 with every run of Latin letters taken out. */
  readonly heading: string;
  /** How many buttons, links and fields the screen has. */
  readonly controls: number;
  /** The controls with no Devanagari letter, digit or rupee sign left in their name once the Latin letters are taken out. */
  readonly unreadable: readonly string[];
}

/**
 * The Hindi-only reader's view of the shaped screen: a control is usable by that reader when part of its name is Devanagari or a
 * number ("Garden room चुनें" is "चुनें"). Latin letters are treated as unreadable whether or not they are marked lang="en", so this
 * holds today and after the language runs are marked (shell-hook.txt J). The booking reference is a Latin code and is not a control.
 */
export const readerView = (page: Page): Promise<ReaderView> =>
  surface(page).evaluate((root) => {
    const clean = (text: string): string => text.replace(/[A-Za-z]+/g, ' ').replace(/\s+/g, ' ').trim();
    const usable = (text: string): boolean => /[\p{Script=Devanagari}0-9₹]/u.test(text);
    const nameOf = (el: Element): string =>
      el.getAttribute('aria-label') ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.textContent ?? '';
    const controls = Array.from(root.querySelectorAll('button, a[href], input, select, textarea')).filter((el) => el.closest('[hidden]') === null);
    return {
      rawHeading: (root.querySelector('h1')?.textContent ?? '').trim(),
      heading: clean(root.querySelector('h1')?.textContent ?? ''),
      controls: controls.length,
      unreadable: controls.filter((el) => !usable(clean(nameOf(el)))).map((el) => `${el.tagName.toLowerCase()} "${nameOf(el).trim().slice(0, 30)}"`),
    };
  });
