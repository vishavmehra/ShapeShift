/**
 * The voice control and the confirm ladder in a real browser, on the proof page (tests/voice/fixture), with the built
 * voice chunk loaded lazily and a fake recognizer (no microphone, no model), so it runs in all three engines.
 * Proves, with the real catalog, intent bus, tap path and dialog presenter:
 *   - voice is off until tapped, and a tap on "Turn on voice" opens no microphone (only Talk does);
 *   - "book" opens the runtime's dialog and never accepts it; "yes" and a "yes" in a sentence do not accept; "no" declines;
 *     only the phrase "confirm" (or the dialog's own label), said whole, clicks the dialog's real accept button, once;
 *   - keyboard operation, the accessibility tree, and axe in every mode and theme for every state.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const MODES = ['lean', 'large-simple', 'one-step'] as const;
const THEMES = ['light', 'dark', 'high-contrast'] as const;

const control = (page: Page): Locator => page.locator('ss-voice-control');
const button = (page: Page, name: string): Locator => control(page).getByRole('button', { name, exact: true });
const status = (page: Page): Locator => control(page).getByRole('status');
const calls = (page: Page) => page.evaluate(() => window.ssVoiceTest.calls());
const runtime = (page: Page) => page.evaluate(() => window.ssVoiceTest.runtime());

async function open(page: Page, o: { mode?: (typeof MODES)[number]; theme?: (typeof THEMES)[number] } = {}): Promise<void> {
  await page.goto('/index.html');
  await page.evaluate(
    ({ mode, theme }) => {
      document.documentElement.setAttribute('data-ss-mode', mode);
      if (theme !== null) document.documentElement.setAttribute('data-ss-theme', theme);
    },
    { mode: o.mode ?? 'lean', theme: o.theme ?? null },
  );
  await expect(control(page).getByRole('button', { name: 'Turn on voice', exact: true })).toBeVisible();
}

/** Turn voice on and wait for "ready". */
async function turnOn(page: Page): Promise<void> {
  await button(page, 'Turn on voice').click();
  await expect(button(page, 'Talk')).toBeVisible();
}

/** Tap Talk, have the fake recognizer hear `words`. */
async function say(page: Page, words: string): Promise<void> {
  await button(page, 'Talk').click();
  await expect(status(page)).toHaveText('Listening…');
  await page.evaluate((w) => window.ssVoiceTest.hear(w), words);
}

const dialog = (page: Page): Locator => page.getByRole('dialog');
const talkInDialog = (page: Page): Locator => dialog(page).getByRole('button', { name: 'Talk', exact: true });

/** The dialog's buttons ignore presses in the first DIALOG_ARM_MS after it opens (NEW-16). */
const armed = (page: Page) => page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);

/** The same, while the runtime's dialog is open: the page behind a modal dialog is inert, so Talk is the one inside the dialog (NEW-1). */
async function sayInDialog(page: Page, words: string): Promise<void> {
  await talkInDialog(page).click();
  await expect(dialog(page).getByRole('status')).toHaveText('Listening…');
  await armed(page); // words said in the first moments would be ignored with the click they make
  await page.evaluate((w) => window.ssVoiceTest.hear(w), words);
}

test.describe('opt-in', () => {
  test('off by default: the consent sentence and one button, nothing asked of the browser', async ({ page }) => {
    await open(page);
    await expect(control(page)).toContainText('Your speech is understood on this device and is not sent anywhere.');
    await expect(control(page)).toContainText('Voice is off.');
    await expect(status(page), 'the live region is empty until a button is pressed (F11): the resting line is plain text').toHaveText('');
    expect(await calls(page)).toMatchObject({ availability: 0, start: 0, install: 0 });
    // the chunk itself is not even fetched until the tap
    const chunkRequests: string[] = [];
    page.on('request', (r) => r.url().includes('shapeshift-voice') && chunkRequests.push(r.url()));
    await page.waitForTimeout(300);
    expect(chunkRequests).toEqual([]);
  });

  test('tapping "Turn on voice" loads the chunk and checks the device, and still opens no microphone', async ({ page }) => {
    await open(page);
    const asked: string[] = [];
    page.on('request', (r) => r.url().includes('shapeshift-voice') && asked.push(new URL(r.url()).pathname));
    await turnOn(page);
    expect(asked).toContain('/shapeshift/shapeshift-voice.js');
    expect(asked.some((p) => p.includes('worker') || p.includes('/models/'))).toBe(false); // nothing of the model yet
    await expect(status(page)).toHaveText('Voice is on. Press Talk, then say what you want.');
    expect(await calls(page)).toMatchObject({ availability: 1, start: 0 });
  });

  test('Talk opens the recognizer for one utterance; the same button becomes Done and keeps focus; Done works the words out', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await button(page, 'Talk').focus();
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('Listening…');
    await expect(button(page, 'Done')).toBeFocused();
    expect(await calls(page)).toMatchObject({ start: 1 });
    await page.keyboard.press('Enter');
    expect(await calls(page)).toMatchObject({ finish: 1 });
    await expect(status(page)).toHaveText('Working out what you said…');
  });

  test('a download is offered with its size first, shows progress, and the same button is where focus stays', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.ssVoiceTest.configure({ availability: 'downloadable', install: 'hang' }));
    await turnOn0(page);
    await expect(control(page)).toContainText('The download is about 46 MB.');
    await expect(status(page)).toHaveText('Voice needs a one-time download to work on this device. Nothing you say leaves it.');
    await button(page, 'Download voice files').click();
    await expect(status(page)).toHaveText('Downloading the voice files… 50%'); // the text names the percent in steps of 25 (T-457)
    await expect(control(page).getByRole('progressbar', { name: 'Downloading the voice files… 50%' })).toHaveJSProperty('value', 0.5);
    await expect(button(page, 'Download voice files')).toHaveAttribute('aria-disabled', 'true');
    await button(page, 'Turn off voice').click();
    await expect(status(page)).toHaveText('Voice is off.');
    expect(await calls(page)).toMatchObject({ unload: 1 });
  });

  test('a blocked microphone is said in words', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await button(page, 'Talk').click();
    await page.evaluate(() => window.ssVoiceTest.fail('denied'));
    await expect(status(page)).toContainText('The microphone is blocked.');
    await expect(button(page, 'Turn on voice')).toBeVisible(); // the way back in
  });

  test('turning voice off frees it, and on again works', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await button(page, 'Turn off voice').click();
    await expect(status(page)).toHaveText('Voice is off.');
    await turnOn(page);
    expect(await calls(page)).toMatchObject({ availability: 2, unload: 1 });
  });
});

async function turnOn0(page: Page): Promise<void> {
  await button(page, 'Turn on voice').click();
  await expect(status(page)).not.toHaveText('Voice is off.');
}

test.describe('the confirm ladder with the real dialog', () => {
  test('"book this room" opens the runtime dialog and does not accept it', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book this room');
    await expect(page.getByRole('dialog', { name: 'Book this room?' })).toBeVisible();
    expect(await page.evaluate(() => window.ssVoiceTest.dialogOpen())).toBe(true);
    expect((await runtime(page)).booked).toBe(0);
    expect((await runtime(page)).taps).toEqual(['$flow.next:voice']); // the press came through the bus as voice
  });

  test('"yes", "ok" and a "yes" inside a sentence never accept; "no" declines (the dialog closes, nothing booked)', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book this room');
    await expect(page.getByRole('dialog')).toBeVisible();
    for (const words of ['yes', 'ok', 'yes please go ahead and book it']) {
      await sayInDialog(page, words);
      await expect(page.getByRole('dialog')).toBeVisible();
      expect((await runtime(page)).booked).toBe(0);
    }
    await sayInDialog(page, 'no');
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await runtime(page)).toMatchObject({ booked: 0, decisions: ['decline'] });
  });

  test('only the explicit phrase "confirm" clicks the dialog\'s real accept button, once', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'confirm'); // nothing open: nothing to confirm, and the primary button is not pressed by it
    expect(await runtime(page)).toMatchObject({ booked: 0, taps: [] });
    await say(page, 'book this room');
    await expect(page.getByRole('dialog')).toBeVisible();
    await sayInDialog(page, 'confirm');
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await runtime(page)).toMatchObject({ booked: 1, decisions: ['accept'] });
    await say(page, 'confirm');
    expect((await runtime(page)).booked).toBe(1); // a second "confirm" with nothing open does nothing
  });

  test('with the dialog open, Talk is inside it, in the tab order before its buttons, and it says what to say; nothing listens until it is pressed', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book this room');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('status')).toHaveText('To confirm, say: Yes, book it. To stop, say: no.');
    expect(await calls(page)).toMatchObject({ start: 1 }); // the dialog opening did not start the microphone
    await page.keyboard.press('Tab'); // the heading has focus; the next stop is Talk, then No, then Yes
    await expect(talkInDialog(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog(page).getByRole('button', { name: 'No, go back' })).toBeFocused();
    await talkInDialog(page).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('button', { name: 'Done', exact: true })).toBeFocused(); // the same button
    expect(await calls(page)).toMatchObject({ start: 2 });
    await page.keyboard.press('Enter'); // Done: one utterance per press
    expect(await calls(page)).toMatchObject({ start: 2, finish: 1 });
    expect((await runtime(page)).booked).toBe(0);
  });

  test('with voice off there is no Talk in the dialog: it appears only when the visitor turned voice on', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Book this room' }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('ss-dialog-talk')).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'No, go back' }).click();
    expect((await calls(page)).start).toBe(0);
  });

  test('words near "confirm" said through the dialog\'s Talk never book; the exact phrase books once; the dialog\'s Talk goes with it', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book this room');
    for (const words of ['confirmed', 'conform', 'con firm', 'confirm it', 'yes', 'yes go ahead and book it']) {
      await sayInDialog(page, words);
      await expect(dialog(page)).toBeVisible();
    }
    expect((await runtime(page)).booked).toBe(0);
    await sayInDialog(page, 'Confirm.');
    await expect(dialog(page)).toBeHidden();
    expect(await runtime(page)).toMatchObject({ booked: 1, decisions: ['accept'] });
    await expect(page.locator('ss-dialog-talk')).toHaveCount(0);
  });

  test('a screen change while listening drops the utterance: words about one screen never act on the next', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await button(page, 'Talk').click();
    await page.evaluate(() => window.ssVoiceTest.screenChanged());
    await expect(button(page, 'Talk')).toBeVisible();
    await page.evaluate(() => window.ssVoiceTest.hear('book this room'));
    expect((await runtime(page)).taps).toEqual([]);
  });

  test('a near miss asks "Did you mean ...?" in the status line and presses nothing', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book');
    await expect(status(page)).toHaveText('Did you mean Book this room?');
    expect((await runtime(page)).taps).toEqual([]);
  });
});

test.describe('flags and partner windows', () => {
  test('with ss.voice off the control is hidden and paints nothing; on again, it is back', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.ssVoiceTest.setFlags({ 'ss.voice': false }));
    await expect(control(page)).toBeHidden();
    await expect(control(page).getByRole('button')).toHaveCount(0);
    await page.evaluate(() => window.ssVoiceTest.setFlags({}));
    await expect(button(page, 'Turn on voice')).toBeVisible();
  });

  test('a partner-window prompt is never answered by voice: no Talk in it, "confirm" and its own label do nothing', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await button(page, 'Talk').click(); // listening when the prompt appears
    await expect(status(page)).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.windowPrompt());
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('ss-dialog-talk')).toHaveCount(0);
    for (const words of ['confirm', 'open it', 'stay here', 'yes confirm', 'no']) {
      await page.evaluate((w) => window.ssVoiceTest.hear(w), words);
    }
    await expect(dialog(page)).toBeVisible();
    expect(await runtime(page)).toMatchObject({ booked: 0, decisions: [], taps: [] });
    // the real tap still works: the visitor presses the dialog's own button, once it is armed (NEW-16: a press in the first moments is ignored)
    await armed(page);
    await dialog(page).getByRole('button', { name: 'Open it' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect.poll(async () => (await runtime(page)).decisions).toEqual(['window:accept']);
  });
});

test.describe('the arming window (NEW-16)', () => {
  // The fake clock stops time: the dialog opens at one instant and stays inside its window until the test lets time run.
  // No actionability waits (they need animation frames), so every press is a dispatched click.
  test('a voice "confirm" in the first moments is ignored, the ladder is still waiting for it, and once armed it books once', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    const tap = (target: Locator) => target.dispatchEvent('click');
    await tap(button(page, 'Turn on voice'));
    await expect(button(page, 'Talk')).toBeVisible();
    await tap(button(page, 'Talk'));
    await expect(status(page)).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.hear('book this room'));
    await expect(dialog(page)).toBeVisible();
    await tap(talkInDialog(page));
    await expect(dialog(page).getByRole('status')).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.hear('confirm'));
    await expect(dialog(page).getByRole('button', { name: 'Talk', exact: true })).toBeVisible(); // the status line is back to ready
    expect(await runtime(page)).toMatchObject({ booked: 0, decisions: [] }); // ignored, not queued
    await expect(dialog(page)).toBeVisible();
    await page.clock.runFor(600);
    await tap(talkInDialog(page));
    await expect(dialog(page).getByRole('status')).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.hear('confirm')); // the ladder was told again that the dialog is still open
    await expect(dialog(page)).toBeHidden();
    expect(await runtime(page)).toMatchObject({ booked: 1, decisions: ['accept'] });
  });

  test('a voice "no" in the first moments is ignored too: nothing is declined until the window has passed', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    const tap = (target: Locator) => target.dispatchEvent('click');
    await tap(button(page, 'Turn on voice'));
    await expect(button(page, 'Talk')).toBeVisible();
    await tap(button(page, 'Talk'));
    await expect(status(page)).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.hear('book this room'));
    await tap(talkInDialog(page));
    await expect(dialog(page).getByRole('status')).toHaveText('Listening…');
    await page.evaluate(() => window.ssVoiceTest.hear('no'));
    await expect(dialog(page).getByRole('button', { name: 'Talk', exact: true })).toBeVisible();
    expect((await runtime(page)).decisions).toEqual([]);
    await page.clock.runFor(600);
    await tap(talkInDialog(page));
    await page.evaluate(() => window.ssVoiceTest.hear('no'));
    await expect(dialog(page)).toBeHidden();
    expect(await runtime(page)).toMatchObject({ booked: 0, decisions: ['decline'] });
  });
});

test.describe('accessibility', () => {
  test('keyboard only: Tab reaches the buttons in order; Enter and Space work them', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Tab'); // the page's own buttons come first
    await button(page, 'Turn on voice').focus();
    await page.keyboard.press('Space');
    await expect(button(page, 'Talk')).toBeFocused(); // the same button, now Talk: focus did not jump
    await page.keyboard.press('Tab');
    await expect(button(page, 'Turn off voice')).toBeFocused();
  });

  test('accessibility tree: the consent sentence, a polite status line, and the buttons by their visible names', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await expect(control(page)).toMatchAriaSnapshot(`
      - paragraph: Voice listens through your microphone only while you press Talk. Your speech is understood on this device and is not sent anywhere.
      - status: Voice is on. Press Talk, then say what you want.
      - button "Talk"
      - button "Turn off voice"
    `);
    expect(await status(page).evaluate((el) => el.tagName)).toBe('P');
  });

  // Every state, in every mode and theme: lean, large and simple, one step; light, dark, high contrast, the OS dark
  // preference and forced colours. axe with WCAG 2.0/2.1/2.2 A and AA and best practice: no violation, nothing incomplete.
  const STATES: ReadonlyArray<readonly [string, (page: Page) => Promise<void>]> = [
    ['off', async () => undefined],
    ['needs download', async (page) => {
      await page.evaluate(() => window.ssVoiceTest.configure({ availability: 'downloadable', install: 'hang' }));
      await turnOn0(page);
    }],
    ['downloading', async (page) => void (await button(page, 'Download voice files').click(), await expect(status(page)).toHaveText(/^Downloading the voice files… \d+%$/))],
    ['ready', async (page) => {
      await button(page, 'Turn off voice').click();
      await page.evaluate(() => window.ssVoiceTest.configure({ availability: 'available' }));
      await turnOn(page);
    }],
    ['dialog open', async (page) => void (await say(page, 'book this room'), await expect(dialog(page)).toBeVisible())],
    ['dialog open, listening', async (page) => void (await talkInDialog(page).click(), await expect(dialog(page).getByRole('status')).toHaveText('Listening…'))],
    ['dialog closed', async (page) => void (await armed(page), await page.evaluate(() => window.ssVoiceTest.hear('no')), await expect(dialog(page)).toBeHidden(), await expect(status(page)).toContainText('Voice is on'))],
    ['listening', async (page) => void (await button(page, 'Talk').click(), await expect(status(page)).toHaveText('Listening…'))],
    ['blocked', async (page) => void (await page.evaluate(() => window.ssVoiceTest.fail('denied')), await expect(status(page)).toContainText('blocked'))],
  ];
  const clean = async (page: Page): Promise<void> => {
    const result = await page.evaluate(() => window.ssVoiceTest.runAxe());
    expect(result).toEqual({ violations: [], incomplete: [] });
  };
  const walk = async (page: Page): Promise<void> => {
    for (const [name, to] of STATES) {
      await to(page);
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await clean(page).catch((e: unknown) => {
        throw new Error(`axe, state "${name}": ${String(e)}`);
      });
    }
  };
  for (const mode of MODES) {
    for (const theme of THEMES) {
      test(`axe in every state (${mode}, ${theme})`, async ({ page }) => {
        await open(page, { mode, theme });
        await walk(page);
      });
    }
    test(`axe in every state (${mode}, OS dark preference)`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await open(page, { mode });
      await walk(page);
    });
    test(`axe in every state (${mode}, forced colours)`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await open(page, { mode });
      await walk(page);
    });
  }

  test('at 320 px nothing scrolls sideways (1.4.10) and the buttons are at least the mode\'s target size', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, { mode: 'large-simple' });
    await turnOn(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    for (const name of ['Talk', 'Turn off voice']) {
      const box = await button(page, name).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(64);
    }
  });
});

// Meera (Deaf, ISL first; design-doc 5.3, audit MP-14 / T-142): nothing the voice control does depends on sound, and it makes none.
// Every state is written text, so she can use the page (the voice control is optional for her) and a hearing companion's voice
// does not matter. Run in all three engines with the fake recognizer.
test.describe('Meera (Deaf): no audio-only path, no sound made (T-142)', () => {
  test('turn on, Talk, a command, the dialog, a spoken confirm: every state is text, and nothing is played or spoken', async ({ page }) => {
    await page.addInitScript(() => {
      const heard: string[] = [];
      (window as unknown as { __sounds: string[] }).__sounds = heard;
      const note = (what: string) => (): void => void heard.push(what);
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.speak = note('speechSynthesis.speak');
      HTMLMediaElement.prototype.play = (): Promise<void> => (heard.push('media.play'), Promise.resolve());
      if (typeof AudioContext !== 'undefined') {
        (window as unknown as { AudioContext: unknown }).AudioContext = class {
          constructor() {
            heard.push('AudioContext');
          }
        };
      }
    });
    await open(page);
    const written = async (): Promise<string> => ((await control(page).innerText()) + (await dialog(page).allInnerTexts()).join(' ')).trim();
    const seen: string[] = [await written()];
    await turnOn(page);
    seen.push(await written());
    await say(page, 'book this room');
    await expect(dialog(page)).toBeVisible();
    seen.push(await written());
    await sayInDialog(page, 'confirm'); // the dialog's own Talk, then the words, once armed (NEW-1, NEW-16)
    await expect(dialog(page)).toBeHidden();
    seen.push(await written());
    for (const text of seen) expect(text, 'each state says what is happening in words').not.toBe('');
    expect(await page.evaluate(() => (window as unknown as { __sounds: string[] }).__sounds)).toEqual([]);
  });

  test('the answer to a command is shown as text: "Did you mean" is a sentence on the page, not a tone', async ({ page }) => {
    await open(page);
    await turnOn(page);
    await say(page, 'book');
    await expect(status(page)).toHaveText('Did you mean Book this room?'); // a written question; she answers it by tapping the button
  });
});
