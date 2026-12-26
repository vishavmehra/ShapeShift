/**
 * Hindi persona (roadmap T-623, T-628): Ramesh, 68, hand tremor, Hindi first, books the Garden room on the real
 * hotel in Large and simple, with the keyboard only (Tab to reach a control, Enter to press it, drop-downs set
 * with selectOption), the model unreachable. Real engine, real Hindi tables (sites/hotel/copy/hi.json,
 * packages/core/src/copy/hi.json), real audit and dialogs; only the request for Hindi is added (see
 * tests/support/hindi.ts for why). Every screen is checked on arrival: focus on the h1 (flow.md §14), axe finds
 * nothing, `lang="hi-IN"` on the screen, Devanagari text, no copy key or raw token on screen, and a line height
 * of at least 1.6 (T-619). The first screen also proves the catalog's own words follow the screen language
 * (T-628): Day, Month, Year, the month names and Decrease/Increase are Hindi, not the English defaults.
 * Automated checks cover only part of WCAG, and the Hindi is a machine draft until a fluent reviewer signs it
 * off (meta.reviewedBy is "pending"): a pass here is not a compliance claim.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';
import { storeCounts, surface, watchModel } from '../support/gate';
import { answerByKeys, CHOOSE, orExplain, readerView, exactly, fillVisible, hi, PRIMARY, press, ROOM_NAME, screenText, startHindi, TABLE } from '../support/hindi';

const MIN_LINE_HEIGHT = 1.6;
const ROUNDING = 0.02;
const SCREEN_WAIT_MS = 45_000;
const MAX_SCREENS = 40;
/** The English defaults of the catalog's own words: none may show on a Hindi screen. */
const ENGLISH_CATALOG_WORDS = /\b(Day|Month|Year|Decrease|Increase|Optional)\b/;
const KEYS = Object.keys(TABLE).filter((k) => k.includes('.') && k.length > 8);

const BOOK = new RegExp(`^(${[hi('action.book_room.commit'), hi('action.book_room.label').replace('⟦P1⟧', ROOM_NAME)].join('|')})$`, 'u');

const heading = (page: Page) => surface(page).getByRole('heading', { level: 1 });
const PART = exactly(hi('screen.part'));
/** The h1, and the "part n of m" line when a step is split (the review is): what tells one screen from the next. */
async function screenKey(page: Page): Promise<string> {
  try {
    const title = ((await heading(page).first().textContent({ timeout: 2_000 })) ?? '').trim();
    const part = surface(page).getByText(PART);
    return `${title}|${(await part.count()) > 0 ? ((await part.first().textContent({ timeout: 2_000 })) ?? '').trim() : ''}`;
  } catch {
    return '|';
  }
}

let readerControls = 0; // controls the Hindi-only reader named, over the whole booking
/**
 * Headings a Hindi-only reader cannot read. The room page's h1 is the room's own name, which is the site's data ("Garden room"),
 * not a copy key: no copy table can translate it. Only that known case is allowed; anything else is a failure.
 */
const dataHeadings: string[] = [];

/** What every shaped screen must be, in Hindi. */
async function checkScreen(page: Page, title: string): Promise<void> {
  await expectFocusOnScreenHeading(page);
  await expectAxeClean(page, `hindi persona: ${title}`);
  const facts = await surface(page).evaluate((root) => {
    const screen = root.querySelector('[data-ss-screen]');
    const style = screen === null ? null : getComputedStyle(screen);
    return {
      rootLang: root.getAttribute('lang'),
      screenLang: screen?.getAttribute('lang') ?? null,
      lineHeight: style === null ? 0 : parseFloat(style.lineHeight) / parseFloat(style.fontSize),
    };
  });
  expect(facts.rootLang, `${title}: lang on the render root`).toBe('hi-IN');
  expect(facts.screenLang, `${title}: lang on the screen`).toBe('hi-IN');
  expect(facts.lineHeight + ROUNDING, `${title}: line height over font size`).toBeGreaterThanOrEqual(MIN_LINE_HEIGHT);
  const text = await screenText(page);
  expect(text, `${title}: Hindi text`).toMatch(/\p{Script=Devanagari}/u);
  expect(text, `${title}: a raw token`).not.toContain('⟦');
  expect(text, `${title}: an English default of the catalog`).not.toMatch(ENGLISH_CATALOG_WORDS);
  expect(KEYS.filter((k) => text.includes(k)), `${title}: a copy key on screen`).toEqual([]);
  // The Hindi-only reader (testing.md §9, T-634): what is left of the screen when Latin letters are taken out must still name every control.
  const reader = await readerView(page);
  if (!/[\p{Script=Devanagari}0-9]/u.test(reader.heading)) {
    expect(reader.rawHeading, `${title}: a heading with no Hindi that is not the room name`).toBe(ROOM_NAME);
    dataHeadings.push(reader.rawHeading);
  }
  expect(reader.unreadable, `${title}: controls a Hindi-only reader cannot name`).toEqual([]);
  readerControls += reader.controls;
}

test.describe.configure({ timeout: 300_000 }); // a shaped booking audits every screen live: 10 to 25 s alone, several times that with three engines on one machine

test('Large and simple in Hindi: a whole booking by keyboard, zero model requests', async ({ page }) => {
  const model = await watchModel(page);
  const notes = await startHindi(page, 'large-simple');
  const seen: string[] = [];
  const dialogs: string[] = [];
  const dialogLangs: string[] = [];
  let last = '';
  for (let guard = 0; guard < MAX_SCREENS; guard += 1) {
    await orExplain(notes, `a screen after "${last}"`, () => expect(heading(page).first()).toBeVisible());
    const key = await screenKey(page);
    const title = key.split('|')[0] ?? '';
    if (key !== last) {
      await checkScreen(page, key);
      if (seen.at(-1) !== title) seen.push(title);
      last = key;
    }
    const screen = surface(page);
    if ((await screen.getByText(/SB-\d{4}/).count()) > 0) break;

    if ((await screen.getByRole('button', { name: CHOOSE }).count()) > 0) {
      await press(page, screen.getByRole('button', { name: CHOOSE }));
    } else if ((await screen.getByRole('button', { name: exactly(hi('action.hold_room.label')) }).count()) > 0) {
      await press(page, screen.getByRole('button', { name: exactly(hi('action.hold_room.label')) }));
      const hold = await answerByKeys(page, exactly(hi('confirm.hold_room.accept')));
      dialogs.push(hold.title);
      dialogLangs.push(hold.lang);
    } else if ((await screen.getByRole('button', { name: BOOK }).count()) > 0) {
      await press(page, screen.getByRole('button', { name: BOOK }));
      const book = await answerByKeys(page, exactly(hi('confirm.book_room.accept')));
      dialogs.push(book.title);
      dialogLangs.push(book.lang);
    } else {
      await fillVisible(page); // what the screen asks (dates, nights, guests, name, email), each field reached with Tab
      await press(page, screen.getByRole('button', { name: PRIMARY }));
    }
    const moved = await expect.poll(() => screenKey(page), { timeout: SCREEN_WAIT_MS }).not.toBe(key).then(() => true, () => false);
    if (!moved && (await screen.getByText(/SB-\d{4}/).count()) === 0) throw new Error(`the screen "${key}" never moved on; seen: ${seen.join(' > ')}; shell notes: ${notes()}`);
  }

  test.info().annotations.push({ type: 'hindi-only-reader', description: `${seen.length} screens, ${readerControls} controls, every control nameable without Latin letters; headings in Latin only (site data): ${[...new Set(dataHeadings)].join(', ') || 'none'}` });
  expect(seen[0]).toBe(hi('step.dates.title.run'));
  expect(seen.at(-1)).toBe(hi('result.title'));
  expect(dialogs).toEqual([hi('confirm.hold_room.heading'), hi('confirm.book_room.heading')]);
  expect(dialogLangs, 'the language that applies to each confirmation dialog (WCAG 3.1.2)').toEqual(['hi-IN', 'hi-IN']);
  await expect(surface(page).getByText(/SB-\d{4}/)).toBeVisible();
  expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
  expect(model.paths(), 'requests to /llm/* during the whole booking').toEqual([]);
});
