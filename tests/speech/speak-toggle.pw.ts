/**
 * Speech output in a real browser, against the fake synthesis in fixture/entry.ts. Contract: docs/accessibility.md §1
 * (1.4.2 Audio Control: off by default, a stop control), §3.1 (no speech in lean), design-doc §16 and §19.
 * Run: see playwright.config.ts.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { StartOptions } from './fixture/entry';

const MODES = ['lean', 'large-simple', 'one-step'] as const;
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const SPEAKING_MODES = ['large-simple', 'one-step'] as const;

const SCREEN_1 = ['Choose your room', 'Two rooms are free for your dates.', 'Which room would you like?'];
const SCREEN_2 = ['Check your booking', 'Your stay', 'Room', 'Sea view', 'Total', '₹4,500'];
const SCREEN_3 = ['Choose your room', 'Part 2 of 3', 'Two rooms are free for your dates.', 'Cancel for free until 1 January.'];
const INTRO = 'Two rooms are free for your dates.';
const RULES = 'Cancel for free until 1 January.';

function fixtureUrl(testInfo: TestInfo): string {
  const dir = testInfo.project.testDir.replaceAll('\\', '/');
  return encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir}/fixture/index.html`);
}

interface Open extends StartOptions {
  readonly theme?: (typeof THEMES)[number];
  readonly screen?: 1 | 2 | 3;
}

async function open(page: Page, testInfo: TestInfo, o: Open): Promise<void> {
  await page.goto(fixtureUrl(testInfo));
  await page.evaluate(
    ({ theme, screen, ...start }) => {
      if (theme !== undefined) document.documentElement.setAttribute('data-ss-theme', theme);
      window.ssSpeech.start(start);
      window.ssSpeech.show(screen ?? 1);
    },
    { ...o, theme: o.theme, screen: o.screen ?? 1 },
  );
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

// The footer control, by its words. Scoped to it: while speech runs, every block button also says "Stop reading".
const control = (page: Page): Locator => page.locator('ss-speak-toggle');
const checkbox = (page: Page): Locator => control(page).getByRole('checkbox', { name: 'Read aloud' });
const stop = (page: Page): Locator => control(page).getByRole('button', { name: 'Stop reading' });
const repeat = (page: Page): Locator => control(page).getByRole('button', { name: 'Repeat' });
/** The block read-aloud buttons the renderer draws after each text block: 0 is the intro, 1 the kept-original rules. */
const reader = (page: Page, index: 0 | 1): Locator => page.locator('ss-button[data-ss-read-block]').nth(index);
const readerButton = (page: Page, index: 0 | 1): Locator => reader(page, index).getByRole('button');
const spoken = (page: Page): Promise<string[]> => page.evaluate(() => window.ssSpeech.spoken());
const queue = (page: Page): Promise<string[]> => page.evaluate(() => window.ssSpeech.queue());

async function expectAxeClean(page: Page): Promise<void> {
  const result = await page.evaluate(() => window.ssSpeech.runAxe());
  expect({ violations: result.violations, incomplete: result.incomplete }).toEqual({ violations: [], incomplete: [] });
}

// ---- axe: 0 violations, 0 incomplete, in every mode and theme, in each state of the control ----------------------

type Look = 'off' | 'on' | 'on, no voice';
async function reach(page: Page, look: Look, mode: (typeof MODES)[number], testInfo: TestInfo, theme?: (typeof THEMES)[number]): Promise<void> {
  // Screen 3 has the part line, a text block and a kept-original block, each with its read-aloud button.
  await open(page, testInfo, { family: mode, voices: look === 'on, no voice' ? 'none' : 'both', screen: 3, ...(theme === undefined ? {} : { theme }) });
  if (look !== 'off' && mode !== 'lean') await checkbox(page).check();
}

for (const mode of MODES) {
  for (const look of ['off', 'on', 'on, no voice'] as const) {
    for (const theme of THEMES) {
      test(`axe: 0 violations, 0 incomplete (${mode}, ${theme}, speech ${look})`, async ({ page }, testInfo) => {
        await reach(page, look, mode, testInfo, theme);
        await expectAxeClean(page);
      });
    }
    test(`axe: OS dark preference without explicit theme (${mode}, speech ${look})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await reach(page, look, mode, testInfo);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ss-bg').trim())).toBe('#121417');
      await expectAxeClean(page);
    });
    test(`axe: forced colours (${mode}, speech ${look})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await reach(page, look, mode, testInfo);
      await expectAxeClean(page);
    });
  }
}

// ---- off by default, and never in lean ---------------------------------------------------------------------------

for (const mode of SPEAKING_MODES) {
  test(`off by default (${mode}): the box is unchecked, no Stop or Repeat, and a screen is not read`, async ({ page }, testInfo) => {
    await open(page, testInfo, { family: mode, voices: 'both' });
    await expect(checkbox(page)).toBeVisible();
    await expect(checkbox(page)).not.toBeChecked();
    await expect(stop(page)).toBeHidden();
    await expect(repeat(page)).toBeHidden();
    await page.evaluate(() => window.ssSpeech.show(2));
    expect(await spoken(page)).toEqual([]);
    expect(await page.evaluate(() => window.ssSpeech.state().enabled)).toBe(false);
  });
}

test('lean mode: no control, nothing is spoken, and code cannot turn speech on', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'lean', voices: 'both' });
  await expect(page.locator('ss-speak-toggle')).toBeHidden();
  await expect(checkbox(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.ssSpeech.enableFromCode();
    window.ssSpeech.show(2);
    window.ssSpeech.show(1);
  });
  expect(await spoken(page)).toEqual([]);
  expect(await page.evaluate(() => window.ssSpeech.state())).toMatchObject({ enabled: false, available: false, speaking: false });
  // Tab never lands on a speech control: the only focusable thing left is nothing.
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('ss-speak-toggle') ?? null)).toBeNull();
});

test('switching to lean while reading stops it at once and hides the control; coming back is off again', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  expect((await queue(page)).length).toBeGreaterThan(0);
  await page.evaluate(() => window.ssSpeech.setFamily('lean'));
  expect(await queue(page)).toEqual([]);
  await expect(page.locator('ss-speak-toggle')).toBeHidden();
  const before = (await spoken(page)).length;
  await page.evaluate(() => window.ssSpeech.show(2));
  expect((await spoken(page)).length).toBe(before);
  await page.evaluate(() => window.ssSpeech.setFamily('one-step'));
  await expect(checkbox(page)).toBeVisible();
  await expect(checkbox(page)).not.toBeChecked();
  await page.evaluate(() => window.ssSpeech.show(1));
  expect((await spoken(page)).length).toBe(before); // still off: a fresh opt-in is needed
});

// ---- the keyboard path -------------------------------------------------------------------------------------------

test('keyboard: Tab from the new h1 reaches the box; Space turns speech on and reads the screen; Stop and Repeat by key; Space turns it off', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1'); // focus on the new screen's h1

  await page.keyboard.press('Tab');
  await expect(checkbox(page)).toBeFocused();
  expect(await checkbox(page).evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  expect(await spoken(page)).toEqual([]); // focus alone starts nothing

  await page.keyboard.press('Space');
  await expect(checkbox(page)).toBeChecked();
  expect(await spoken(page)).toEqual(SCREEN_1); // a press on the box reads the screen already shown
  expect(await page.evaluate(() => window.ssSpeech.state().speaking)).toBe(true);

  await page.keyboard.press('Tab');
  await expect(stop(page)).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await queue(page)).toEqual([]); // stopped by key
  expect(await page.evaluate(() => window.ssSpeech.state())).toMatchObject({ enabled: true, speaking: false });
  await expect(stop(page)).toBeFocused(); // focus did not move

  await page.keyboard.press('Tab');
  await expect(repeat(page)).toBeFocused();
  await page.keyboard.press('Space');
  expect(await spoken(page)).toEqual([...SCREEN_1, ...SCREEN_1]); // Repeat read it again
  expect(await queue(page)).toEqual(SCREEN_1);

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(checkbox(page)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(checkbox(page)).not.toBeChecked();
  expect(await queue(page)).toEqual([]);
  await expect(stop(page)).toBeHidden();
  await expect(repeat(page)).toBeHidden();
  await expect(checkbox(page)).toBeFocused();
});

test('accessibility tree: a checkbox named Read aloud; on, two buttons named by their words', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'one-step', voices: 'both' });
  await expect(page.locator('ss-speak-toggle')).toMatchAriaSnapshot('- checkbox "Read aloud"');
  await checkbox(page).check();
  await expect(page.locator('ss-speak-toggle')).toMatchAriaSnapshot(`
    - checkbox "Read aloud" [checked]
    - button "Stop reading"
    - button "Repeat"
  `);
});

test('markup: native checkbox in its label, native buttons, no ARIA roles, no live region', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  const info = await page.locator('ss-speak-toggle').evaluate((host) => ({
    boxes: [...host.querySelectorAll('input')].map((i) => `${i.type}:${i.closest('label') !== null}`),
    buttons: host.querySelectorAll('button').length,
    roles: [...host.querySelectorAll('[role]')].map((e) => e.getAttribute('role')),
    live: host.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length,
    ariaOnBox: [...(host.querySelector('input')?.getAttributeNames() ?? [])].filter((n) => n.startsWith('aria-')),
  }));
  expect(info).toEqual({ boxes: ['checkbox:true'], buttons: 2, roles: [], live: 0, ariaOnBox: [] });
});

// ---- speech stops on a screen change ----------------------------------------------------------------------------

test('a screen change cuts off the old screen and reads the new one; Repeat then reads the new screen, never the old', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  expect(await queue(page)).toEqual(SCREEN_1);
  const cancelsBefore = await page.evaluate(() => window.ssSpeech.cancels());

  await page.evaluate(() => window.ssSpeech.show(2));
  expect(await queue(page)).toEqual(SCREEN_2); // none of screen 1 is still waiting
  expect(await page.evaluate(() => window.ssSpeech.cancels())).toBeGreaterThan(cancelsBefore);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1'); // and focus is on the new h1, as it must be
  await expect(checkbox(page)).toBeChecked(); // the choice survives the screen

  await repeat(page).click();
  expect((await spoken(page)).slice(-SCREEN_2.length)).toEqual(SCREEN_2);
});

test('the review screen is read with its price: heading, group, each term then its value, nothing invented', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'one-step', voices: 'both', screen: 2 });
  await checkbox(page).check();
  expect(await spoken(page)).toEqual(SCREEN_2);
});

test('Stop reading really stops: nothing is queued afterwards and the box stays on', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  await stop(page).click();
  expect(await queue(page)).toEqual([]);
  await expect(checkbox(page)).toBeChecked();
});

// ---- voices: on this device only ---------------------------------------------------------------------------------

test('no voice for the language: nothing is spoken, one sentence says so, and the box points to it', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'none' });
  await checkbox(page).check();
  expect(await spoken(page)).toEqual([]);
  const note = page.locator('ss-speak-toggle .ss-speak-note');
  await expect(note).toHaveText('This device has no voice for this language, so nothing can be read aloud.');
  await expect(checkbox(page)).toHaveAccessibleDescription(/no voice for this language/);
  await checkbox(page).uncheck();
  await expect(note).toBeHidden();
  await expect(checkbox(page)).not.toHaveAttribute('aria-describedby', /.+/);
});

test('a server voice is never used, even when it is the only one for the language', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'online-only' });
  await checkbox(page).check();
  expect(await spoken(page)).toEqual([]);
  await expect(page.locator('ss-speak-toggle .ss-speak-note')).toBeVisible();
});

test('a Hindi page speaks with the Hindi voice', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', locale: 'hi-IN' });
  await checkbox(page).check();
  expect([...new Set(await page.evaluate(() => window.ssSpeech.voiceLangs()))]).toEqual(['hi-IN']);
});

// ---- the control itself: size, words, reflow ---------------------------------------------------------------------

for (const mode of SPEAKING_MODES) {
  test(`targets (${mode}): the box's label, Stop and Repeat are at least the mode's target size`, async ({ page }, testInfo) => {
    await open(page, testInfo, { family: mode, voices: 'both' });
    await checkbox(page).check();
    const target = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ss-target')));
    expect(target).toBe(64); // large-simple and one-step; lean never shows the control
    for (const box of [await checkbox(page).locator('xpath=ancestor::label').boundingBox(), await stop(page).boundingBox(), await repeat(page).boundingBox()]) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(target - 0.5);
    }
  });
}

test('focus ring: the label shows the mode ring when the box has keyboard focus', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await page.keyboard.press('Tab');
  const ring = await page.locator('ss-speak-toggle .ss-speak-switch').evaluate((label) => {
    const cs = getComputedStyle(label);
    return { style: cs.outlineStyle, width: cs.outlineWidth };
  });
  expect(ring).toEqual({ style: 'solid', width: '4px' });
});

test('a language switch redraws the words in place: focus and the choice are kept', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  await checkbox(page).focus(); // a click does not focus a checkbox in Safari, so say it: the point is that a redraw keeps focus
  await page.evaluate(() => window.ssSpeech.setCopy({ 'speech.toggle': 'पढ़कर सुनाएँ', 'speech.stop': 'पढ़ना रोकें', 'speech.repeat': 'दोहराएँ' }));
  const hindi = control(page).getByRole('checkbox', { name: 'पढ़कर सुनाएँ' });
  await expect(hindi).toBeChecked();
  await expect(hindi).toBeFocused();
  await expect(control(page).getByRole('button', { name: 'पढ़ना रोकें' })).toBeVisible();
  await expect(control(page).getByRole('button', { name: 'दोहराएँ' })).toBeVisible();
  // the block buttons are redrawn in the new words too (they say Stop while the screen is being read)
  await expect(readerButton(page, 0)).toHaveAccessibleName('पढ़ना रोकें');
});

for (const mode of SPEAKING_MODES) {
  test(`reflow at 320 px and text spacing (${mode}), speech on with the no-voice note, on the part-and-blocks screen`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, testInfo, { family: mode, voices: 'none', theme: 'light', screen: 3 });
    await checkbox(page).check();
    const measure = (): Promise<{ sideways: boolean; overflowing: string[] }> =>
      page.evaluate(() => {
        const overflowing = [...document.querySelectorAll('main *')]
          .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.tagName.toLowerCase());
        return { sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth, overflowing };
      });
    expect(await measure()).toEqual({ sideways: false, overflowing: [] });
    await page.addStyleTag({
      content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-block-end: 2em !important; }',
    });
    expect(await measure()).toEqual({ sideways: false, overflowing: [] });
  });
}

// ---- the real speechSynthesis (what this engine does; the fake above proves our logic, this proves our assumptions) --

test('the real speechSynthesis: the API exists, voices have the fields we read, and a cancelled utterance settles', async ({ page, browserName }, testInfo) => {
  await page.goto(fixtureUrl(testInfo));
  const real = await page.evaluate(() => window.ssSpeech.probeRealApi());
  test.info().annotations.push({
    type: `speechSynthesis in ${browserName}`,
    description: `present ${String(real.present)}, voices ${real.voices}, device-local ${real.local}, cancelled utterance ended with: ${String(real.cancelled)}`,
  });
  test.skip(!real.present, `${browserName} in this Playwright build has no speechSynthesis: the control hides (next test), which is the right answer`);
  expect(real.shapesOk, 'every voice has lang, localService and default').toBe(true);
  test.skip(real.local === 0, 'this engine has no device-local voice here (headless): the cancel behaviour could not be observed');
  expect(['error', 'end']).toContain(real.cancelled); // never "none": a cancelled utterance must settle, or speaking would stick on
});

test('with this engine\'s own speechSynthesis (or none): the control is there only if the engine can speak, off, and says nothing', async ({ page, browserName }, testInfo) => {
  await page.goto(fixtureUrl(testInfo));
  await page.evaluate(() => window.ssSpeech.startReal({ family: 'large-simple', locale: 'en-IN' }));
  const hasApi = await page.evaluate(() => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
  test.info().annotations.push({ type: `speechSynthesis in ${browserName}`, description: hasApi ? 'present' : 'absent: the control hides' });
  if (!hasApi) {
    await expect(page.locator('ss-speak-toggle')).toBeHidden();
    expect(await page.evaluate(() => window.ssSpeech.state().available)).toBe(false);
    return;
  }
  await expect(checkbox(page)).toBeVisible();
  await expect(checkbox(page)).not.toBeChecked();
  expect(await page.evaluate(() => window.ssSpeech.state())).toMatchObject({ enabled: false, available: true, speaking: false });
  await page.evaluate(() => window.ssSpeech.show(2));
  expect(await page.evaluate(() => window.ssSpeech.state().speaking)).toBe(false); // off by default, on the real API too
});

// ---- "Part n of m" ------------------------------------------------------------------------------------------------

test('a paged screen is read as heading, then "Part 2 of 3", then its facts (speech on)', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  await checkbox(page).check();
  expect(await spoken(page)).toEqual(SCREEN_3);
  await expect(page.locator('ss-text-block[data-ss-part]')).toHaveAttribute('text', 'Part 2 of 3'); // what is spoken is what is shown
});

// ---- read-aloud for one block (and TD-45: a kept-original block) ------------------------------------------------

test('blocks, speech off: only the kept-original block offers Read aloud; a press reads exactly its text and speech stays off', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  await expect(reader(page, 0)).toBeHidden(); // the ordinary block: no button until the visitor turns speech on
  await expect(reader(page, 1)).toBeVisible();
  await expect(readerButton(page, 1)).toHaveAccessibleName('Read aloud');
  expect(await spoken(page)).toEqual([]);

  await readerButton(page, 1).click();
  expect(await spoken(page)).toEqual([RULES]);
  expect(await page.evaluate(() => window.ssSpeech.state().enabled)).toBe(false); // a press is a request, not an opt-in
  await expect(checkbox(page)).not.toBeChecked();
  await expect(readerButton(page, 1)).toHaveAccessibleName('Stop reading'); // the stop control is where the visitor pressed (1.4.2)

  await readerButton(page, 1).click();
  expect(await queue(page)).toEqual([]);
  await expect(readerButton(page, 1)).toHaveAccessibleName('Read aloud');

  await readerButton(page, 1).click(); // and it can be read again
  expect(await queue(page)).toEqual([RULES]);
  await page.evaluate(() => window.ssSpeech.show(1)); // a screen change stops it, and the new screen stays silent (speech off)
  expect(await queue(page)).toEqual([]);
});

test('blocks, speech on: every block has a button; a press stops what is being read, then reads that block alone', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  await checkbox(page).check();
  await expect(reader(page, 0)).toBeVisible();
  await expect(reader(page, 1)).toBeVisible();
  expect(await queue(page)).toEqual(SCREEN_3);
  await expect(readerButton(page, 0)).toHaveAccessibleName('Stop reading'); // the screen is being read

  await readerButton(page, 0).click();
  expect(await queue(page)).toEqual([]);
  await expect(readerButton(page, 0)).toHaveAccessibleName('Read aloud');
  await readerButton(page, 0).click();
  expect(await queue(page)).toEqual([INTRO]); // that block only, not the screen
  await readerButton(page, 0).click(); // stop it
  await readerButton(page, 1).click();
  expect(await queue(page)).toEqual([RULES]);
  await expect(checkbox(page)).toBeChecked(); // the choice is unchanged
});

test('blocks: reachable and pressable by keyboard (Tab to the button, Enter reads, Space stops)', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1');
  await page.keyboard.press('Tab');
  await expect(readerButton(page, 1)).toBeFocused(); // the only visible one; the heading and text blocks are not stops
  await page.keyboard.press('Enter');
  expect(await queue(page)).toEqual([RULES]);
  await expect(readerButton(page, 1)).toBeFocused(); // focus did not move
  await page.keyboard.press('Space');
  expect(await queue(page)).toEqual([]);
});

test('blocks: a button is at least the mode target size', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  const box = await readerButton(page, 1).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(64 - 0.5);
});

test('blocks: no local voice means no button, even for the kept-original block', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'none', screen: 3 });
  await expect(reader(page, 0)).toBeHidden();
  await expect(reader(page, 1)).toBeHidden();
  expect(await spoken(page)).toEqual([]);
});

test('blocks, lean: no button, and even a forced click reads nothing', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'lean', voices: 'both', screen: 3 });
  await expect(reader(page, 0)).toBeHidden();
  await expect(reader(page, 1)).toBeHidden();
  await page.evaluate(() => (document.querySelectorAll('[data-ss-read-block]')[1] as HTMLElement).click());
  expect(await spoken(page)).toEqual([]);
});

test('blocks: going to lean while one is read stops it and hides the buttons', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', screen: 3 });
  await readerButton(page, 1).click();
  expect(await queue(page)).toEqual([RULES]);
  await page.evaluate(() => window.ssSpeech.setFamily('lean'));
  expect(await queue(page)).toEqual([]);
  await expect(reader(page, 1)).toBeHidden();
});

// ---- D-163: a preset with speech on enables it at boot -----------------------------------------------------------

test('a preset with speech on: the box is checked and the first screen is read; the stop control is right there', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both', speechOn: true });
  await expect(checkbox(page)).toBeChecked();
  expect(await spoken(page)).toEqual(SCREEN_1);
  await stop(page).click();
  expect(await queue(page)).toEqual([]);
});

test('a preset with speech on does nothing in lean: no control, nothing read', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'lean', voices: 'both', speechOn: true });
  await expect(control(page)).toBeHidden();
  expect(await spoken(page)).toEqual([]);
  expect(await page.evaluate(() => window.ssSpeech.state().enabled)).toBe(false);
});

// ---- the Concierge's answer, sentence by sentence (S-21) --------------------------------------------------------------

const A = 'Breakfast is served from seven.';
const B = 'It costs nothing extra.';

test('an answer is read sentence by sentence as each arrives; a new answer cuts the screen; Repeat reads the answer; a screen change cuts it', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await checkbox(page).check();
  expect(await queue(page)).toEqual(SCREEN_1);

  await page.evaluate(() => window.ssSpeech.beginAnswer());
  expect(await queue(page)).toEqual([]); // the question was sent: the screen reading stops
  await page.evaluate((text) => window.ssSpeech.sentence(text), A);
  await page.evaluate((text) => window.ssSpeech.sentence(text), B);
  expect(await queue(page)).toEqual([A, B]); // queued in order, not interrupting each other

  await stop(page).click();
  await repeat(page).click();
  expect(await queue(page)).toEqual([A, B]); // Repeat reads the answer, not the screen

  await page.evaluate(() => window.ssSpeech.show(2));
  expect(await queue(page)).toEqual(SCREEN_2);
  await repeat(page).click();
  expect(await queue(page)).toEqual(SCREEN_2); // and after a screen change Repeat is the screen again
});

test('an answer is silent when speech is off, and in lean', async ({ page }, testInfo) => {
  await open(page, testInfo, { family: 'large-simple', voices: 'both' });
  await page.evaluate(() => {
    window.ssSpeech.beginAnswer();
    window.ssSpeech.sentence('Breakfast is served from seven.');
  });
  expect(await spoken(page)).toEqual([]);

  await page.evaluate(() => window.ssSpeech.setFamily('lean'));
  await page.evaluate(() => {
    window.ssSpeech.beginAnswer();
    window.ssSpeech.sentence('Breakfast is served from seven.');
  });
  expect(await spoken(page)).toEqual([]);
});
