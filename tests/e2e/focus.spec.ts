/**
 * focus (docs/flow.md §14, T-381, T-367, T-368): where focus goes on each transition of the shaped booking, in all
 * three modes, and that nothing else says the same words. Each test names its row of the §14 table.
 *   New step            the step's h1 (tabindex -1) has focus and nothing else does; no live region is written; nothing is spoken
 *   Error on submit     the error summary's heading; each link in it moves focus to its own field
 *   Dialog opens        the dialog's heading, not "Yes"
 *   Dialog closes       the control that opened it (opened by keyboard: WebKit does not focus a clicked button, docs/testing.md §6.2)
 *   Review: Change      the step that owns the group, then the review again
 *   Digit key           option n of the choice group focus is in; nothing is chosen, the screen does not change
 * Rows that other specs prove: hold warning and More time (hold-watch.spec.ts), reconcile result (gate-reconcile.spec.ts),
 * concierge answer stays on the input (hotel-assistant.spec.ts). "Mode change" has no control on the shaped screens yet
 * (B-072), and "fail-open" needs the fault hook (scratchpad/integration/b9/shell-hook.txt).
 * Located by role and name; "Is any assistive technology running?" is never asked, and the last test checks the sources do not ask.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ANNOUNCE_MIN_GAP_MS } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { toFields } from '../support/fields';
import { expectFocusOnScreenHeading } from '../support/focus';
import { answerDialog, BUTTON, bookNow, driveTo, fillVisible, MODES, openInMode, surface, TITLE, watchModel } from '../support/gate';
import type { Mode } from '../support/gate';
import { watchLive, watchSpeech } from '../support/live';
import type { LiveWatch } from '../support/live';

/** The one line the shell may say while a read runs (status-line.ts `running`): the text of core copy `status.working`. */
const BUSY = (JSON.parse(readFileSync(new URL('../../packages/core/src/copy/en.json', import.meta.url), 'utf8')) as Record<string, { text?: string }>)['status.working']?.text ?? '';

/** Wait until the live regions have written nothing for two throttle gaps: what the visitor's own presses said has landed. */
async function settled(live: LiveWatch): Promise<void> {
  let last = -1;
  await expect
    .poll(async () => {
      const count = (await live.writes()).length;
      const quiet = count === last;
      last = count;
      return quiet;
    }, { intervals: [ANNOUNCE_MIN_GAP_MS * 2] })
    .toBe(true);
}

const h1 = (page: Page) => surface(page).getByRole('heading', { level: 1 });
const primary = (page: Page) => surface(page).getByRole('button', { name: BUTTON.primary });

/** Where focus is, as facts about the element (never its content beyond the heading's own words). */
const focusFacts = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a?.tagName ?? '',
      inSurface: a?.closest('#ss-root') != null,
      tabindex: a?.getAttribute('tabindex') ?? null,
      headings: document.querySelectorAll('#ss-root h1').length,
    };
  });

/** Press the control with the keyboard, so every engine has an opener to return to (a mouse click does not focus a button in WebKit). */
async function press(page: Page, name: RegExp): Promise<void> {
  await surface(page).getByRole('button', { name }).focus();
  await page.keyboard.press('Enter');
}

test.describe('New step: focus on the h1, nothing announced, nothing spoken (flow.md §14; A/Q28, A/AQ8)', () => {
  test('the two spies see what they are there to see (positive control: a write to a status region, a call to speak)', async ({ page }) => {
    const live = await watchLive(page);
    const speech = await watchSpeech(page);
    await page.goto('index.html');
    await live.clear();
    await page.evaluate(() => {
      const region = document.querySelector('[role="status"]');
      if (region) region.textContent = 'control text';
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    });
    expect((await live.writes()).some((w) => w.includes('control text')), 'a write into a role=status region is seen').toBe(true);
    if (await speech.available()) expect(await speech.calls(), 'a call to speak is counted').toBe(1);
  });

  for (const mode of MODES) {
    test(`${mode}: each new step puts focus on its own h1 alone and writes no live region`, async ({ page }) => {
      test.slow();
      const live = await watchLive(page);
      const speech = await watchSpeech(page);
      await watchModel(page);
      await openInMode(page, mode);
      await expectFocusOnScreenHeading(page); // the first screen, after the chooser
      await live.clear(); // the page's boot and the chooser write their own status lines
      // Every step the Next/Continue/Show-rooms button takes (the stay, then the parts of a split step), up to three: a change of screen has nothing to say but the heading.
      const screen = async (): Promise<string> => `${(await h1(page).textContent()) ?? ''}|${(await surface(page).getByText(/^Part \d+ of \d+$/).allTextContents()).join()}`;
      let steps = 0;
      const said: string[] = []; // what the live regions were written with while a screen changed
      const choosing = (): Promise<number> => surface(page).getByRole('button', { name: /^Choose / }).count().then(async (n) => n + (await surface(page).getByRole('radio').count()));
      // A screen that offers rooms to choose from is a choice, not a plain step: the way on is the chosen room (the digit-key tests walk it).
      while (steps < 3 && (await primary(page).count()) > 0 && (await choosing()) === 0) {
        const before = await screen();
        await fillVisible(page);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // a typed number is committed (`change`) when the box loses focus; a visitor's Tab does it, the test's fill does not
        await settled(live); // a press on a stepper says the new number, a moment later (D-64, throttled): that is the control answering the visitor, not the screen changing
        await live.clear();
        await primary(page).click();
        await expect.poll(screen).not.toBe(before);
        said.push(...(await live.writes()));
        await expectFocusOnScreenHeading(page);
        expect(await focusFacts(page), 'only the h1 has focus; it is the only h1').toEqual({ tag: 'H1', inSurface: true, tabindex: '-1', headings: 1 });
        await expectAxeClean(page, `focus: new step, ${mode}`);
        steps += 1;
      }
      expect(steps, 'the walk took at least one step').toBeGreaterThan(0);
      expect(BUSY, 'the busy line was found in core copy').not.toBe('');
      // "Working on it" is said while a read runs, before the screen changes; nothing else is: the new h1 has focus and is read by the screen reader (A/Q28).
      expect(said.filter((w) => !w.endsWith(`: ${BUSY}`)), 'a change of screen writes nothing but the busy line into a live region').toEqual([]);
      expect(await live.holding(), 'no live region still holds text on the new screen').toEqual([]);
      expect(await speech.calls(), 'speech is off unless the visitor turns it on').toBe(0);
      await page.keyboard.press('Tab'); // the h1 is where sequential navigation starts: the next stop is inside the screen
      expect((await focusFacts(page)).inSurface).toBe(true);
    });
  }
});

test.describe('Error on submit: the summary heading has focus; each link moves focus to its field (flow.md §14)', () => {
  for (const mode of MODES) {
    test(`${mode}: a refused Continue focuses the summary, and each link leads to its own field`, async ({ page }) => {
      test.slow();
      const live = await watchLive(page);
      await watchModel(page);
      await openInMode(page, mode);
      await toFields(page);
      await live.clear();
      await primary(page).click(); // nothing typed
      const summary = page.locator('ss-error-summary');
      await expect(summary.getByRole('heading', { level: 2 })).toBeFocused();
      const links = summary.getByRole('link');
      const fields = surface(page).getByRole('textbox');
      const count = await links.count();
      expect(count, 'one link per empty field').toBeGreaterThan(0);
      expect(count).toBe(await fields.count());
      for (let i = 0; i < count; i += 1) {
        await links.nth(i).click();
        await expect(fields.nth(i), `the link ${i + 1} leads to field ${i + 1}`).toBeFocused();
      }
      expect(await live.writes(), 'the summary is reached by focus, not by a second announcement').toEqual([]);
    });
  }
});

test.describe('Dialogs: heading when it opens, the opener when it closes (flow.md §14; S-11, S-12b)', () => {
  for (const mode of MODES) {
    test(`${mode}: the hold dialog opens on its heading; No and Esc return focus to "Hold this room"; Yes goes on to the next h1`, async ({ page }) => {
      test.slow();
      await watchModel(page);
      await openInMode(page, mode);
      await driveTo(page, 'hold');
      const opener = surface(page).getByRole('button', { name: BUTTON.hold });
      const roomTitle = (await h1(page).textContent()) ?? ''; // the room's own screen: "Garden room", or "Your room" in lean

      await press(page, BUTTON.hold);
      await answerDialog(page, BUTTON.no); // checks the heading had focus
      await expect(opener, 'No: focus is back on the control that opened the dialog').toBeFocused();
      await expect(h1(page), 'No: still on the room').toHaveText(roomTitle);

      await press(page, BUTTON.hold);
      await expect(page.getByRole('dialog').getByRole('heading')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(opener, 'Esc: the same').toBeFocused();

      await press(page, BUTTON.hold);
      await answerDialog(page, BUTTON.yes);
      // The opener is gone with its screen, which is drawn again (the held room, or the details): so focus goes to its h1, never stays on a control that is no longer there.
      await expect(surface(page).getByRole('button', { name: /^(More time|Check your booking|Continue|Next)$/ }).first()).toBeVisible();
      await expectFocusOnScreenHeading(page);
    });
  }

  for (const mode of ['lean', 'large-simple'] as const) {
    test(`${mode}: the booking dialog's No returns focus to the Book button (S-12b)`, async ({ page }) => {
      test.slow();
      await watchModel(page);
      await openInMode(page, mode);
      await driveTo(page, 'book');
      await press(page, BUTTON.book);
      await answerDialog(page, BUTTON.no);
      await expect(surface(page).getByRole('button', { name: BUTTON.book })).toBeFocused();
    });
  }

  test('one-step: the teach-back, then the booking dialog opens on its heading; No leaves focus inside the screen', async ({ page }) => {
    test.slow();
    await watchModel(page);
    await openInMode(page, 'one-step');
    await driveTo(page, 'book');
    await bookNow(page); // answers the teach-back correctly; the dialog is open
    await answerDialog(page, BUTTON.no);
    expect((await focusFacts(page)).inSurface, 'focus is not lost to the body').toBe(true);
  });
});

test.describe('Review: Change goes to the step that owns the group, then back to the review (flow.md §14; D-75)', () => {
  const part = (page: Page) => surface(page).getByText(/^Part \d+ of \d+$/);
  /** What identifies the screen: its heading and "Part n of m". */
  const key = async (page: Page): Promise<string> => `${await h1(page).textContent()}|${(await part(page).count()) > 0 ? await part(page).first().textContent() : ''}`;

  for (const mode of MODES) {
    test(`${mode}: Change on the details lands on the details' h1; finishing them returns to the review's h1`, async ({ page }) => {
      test.slow();
      await watchModel(page);
      await openInMode(page, mode);
      await driveTo(page, 'review');
      const change = surface(page).getByRole('button', { name: /^Change Your details/ });
      for (let guard = 0; guard < 6 && (await change.count()) === 0; guard += 1) {
        const here = await key(page);
        await primary(page).click(); // the review is split into parts in the large and one-step modes
        await expect.poll(() => key(page)).not.toBe(here);
      }
      const reviewTitle = (await h1(page).textContent()) ?? '';
      await change.click();
      await expect(h1(page), 'Change leaves the review for the step that owns the details').not.toHaveText(reviewTitle);
      await expectFocusOnScreenHeading(page);
      for (let guard = 0; guard < 4 && !TITLE.review.test((await h1(page).textContent()) ?? ''); guard += 1) {
        const here = await key(page);
        await fillVisible(page);
        await primary(page).click();
        await expect.poll(() => key(page)).not.toBe(here);
        await expectFocusOnScreenHeading(page); // every part is a new screen
      }
      await expect(h1(page)).toHaveText(TITLE.review);
      await expectFocusOnScreenHeading(page);
    });
  }
});

test.describe('Digit key: focus moves to option n, nothing is chosen (flow.md §14; WCAG 2.1.4)', () => {
  /** From the first screen to the list of rooms. */
  async function toRooms(page: Page, mode: Mode): Promise<void> {
    const rooms = (): ReturnType<Page['locator']> => (mode === 'lean' ? surface(page).getByRole('radio') : surface(page).getByRole('button', { name: /^Choose / }));
    for (let guard = 0; guard < 6 && (await rooms().count()) === 0; guard += 1) {
      const before = (await h1(page).textContent()) ?? '';
      await fillVisible(page);
      await primary(page).click();
      await expect(h1(page)).not.toHaveText(before, { timeout: 20_000 });
    }
    await expect(rooms().first()).toBeVisible();
  }
  const options = (page: Page, mode: Mode) =>
    mode === 'lean' ? surface(page).getByRole('radio') : surface(page).getByRole('button', { name: /^Choose / });

  for (const mode of MODES) {
    test(`${mode}: pressing 2 and 3 in the rooms moves focus to rooms 2 and 3 and chooses none; 9 does nothing`, async ({ page }) => {
      test.slow();
      await watchModel(page);
      await openInMode(page, mode);
      await toRooms(page, mode);
      const rooms = options(page, mode);
      const count = await rooms.count();
      expect(count, 'the worked example has three free rooms').toBe(3);
      const title = (await h1(page).textContent()) ?? '';
      await rooms.first().focus();
      for (const n of [2, 3, 1]) {
        await page.keyboard.press(String(n));
        await expect(rooms.nth(n - 1), `digit ${n}`).toBeFocused();
        await expect(h1(page), 'no screen change').toHaveText(title);
      }
      await page.keyboard.press('9'); // there is no ninth option
      await expect(rooms.nth(0)).toBeFocused();
      if (mode === 'lean') for (let i = 0; i < count; i += 1) await expect(rooms.nth(i), 'nothing was chosen').not.toBeChecked();
      await expect(h1(page)).toHaveText(title);
    });
  }
});

/** The part of a source file that is code: // and block comments removed (a comment may name the products a feature was checked with). */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
/** A product name or the user-agent string is what a "which assistive technology is this?" check has to read. */
const DETECTION = /\b(nvda|jaws|voiceover|talkback|zoomtext|supernova|dragon ?naturally ?speaking|userAgent|userAgentData)\b/i;

function sourcesUnder(dir: URL, extensions: readonly string[]): URL[] {
  return readdirSync(dir, { recursive: true })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => extensions.some((e) => path.endsWith(e)) && !path.split('/').some((part) => ['node_modules', 'dist', 'runtime', 'test'].includes(part)))
    .map((path) => new URL(path, dir));
}

test.describe('No assistive-technology detection (A/Q28; CLAUDE.md §11 rule 5)', () => {
  test('the check itself finds a user-agent test and a product name, and ignores a comment that names one (negative control)', () => {
    expect(DETECTION.test(codeOf('if (navigator.userAgent.includes("x")) run();'))).toBe(true);
    expect(DETECTION.test(codeOf('const reader = "NVDA";'))).toBe(true);
    expect(DETECTION.test(codeOf('// proven in NVDA + Firefox\nconst a = 1; /* VoiceOver */'))).toBe(false);
  });

  test('no shipped source reads the user agent or names a screen reader or other assistive product', async ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'reads files, no browser: one run is enough');
    const roots = ['../../packages/core/src/', '../../sites/hotel/js/', '../../sites/hotel/src/', '../../sites/taxi/js/', '../../sites/steward/js/'];
    const files = roots.flatMap((root) => {
      try {
        return sourcesUnder(new URL(root, import.meta.url), ['.ts', '.js', '.mjs']);
      } catch {
        return []; // a site that is not in this checkout
      }
    });
    expect(files.length, 'the scan found the sources').toBeGreaterThan(50);
    const hits = files.filter((file) => DETECTION.test(codeOf(readFileSync(file, 'utf8')))).map((f) => f.pathname.split('/').slice(-3).join('/'));
    expect(hits, 'files that read the user agent or name an assistive product in code').toEqual([]);
  });
});
