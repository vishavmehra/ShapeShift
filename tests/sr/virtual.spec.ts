/**
 * A fast check with @guidepup/virtual-screen-reader, in Chromium, on any OS (docs/testing.md §3, §8). It reads
 * the hotel's shaped screens in Site mode (lean) the way a screen reader walks the accessibility tree: the h1
 * once, no control without a name, the error summary, the review's price lines in order with the locked term.
 *
 * This is an approximation, NOT evidence (docs/testing.md §3): it says nothing about VoiceOver, NVDA or JAWS and
 * proves no claim of compliance. It catches the cheap mistakes before a Mac run. It skips, with the reason,
 * when @guidepup/virtual-screen-reader is not installed. The package is bundled for the page with esbuild
 * (already a dev dependency), so no extra file is served and nothing comes from a CDN.
 *
 * VERIFY IN VIRTUAL-SCREEN-READER: start({ container }), next(), lastSpokenPhrase(), spokenPhraseLog(), stop(),
 * and that the bundle builds for the browser (esbuild, platform "browser").
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BUTTON, driveTo, openInMode, QUOTE } from '../support/gate';
import { errorSummaryTitle, lockedTerm } from './lib/copy';
import { amountRe, escapeRe, firstSaid, timesSaid } from './lib/speech';

const PACKAGE = '@guidepup/virtual-screen-reader';
const ROOT = new URL('../../', import.meta.url);
const installed = existsSync(new URL(`node_modules/${PACKAGE}/package.json`, ROOT));
test.skip(!installed, `${PACKAGE} is not installed (npm i -D ${PACKAGE}); this check is skipped, it is not a pass`);

/** Most VO+Right presses in one read-through. */
const STEPS_MAX = 80;

let script = '';
test.beforeAll(async () => {
  if (!installed) return;
  const built = await build({
    stdin: { contents: `import { virtual } from '${PACKAGE}'; window.__virtual = virtual;`, resolveDir: fileURLToPath(ROOT), loader: 'js' },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"test"' },
    write: false,
    logLevel: 'silent',
  });
  script = built.outputFiles[0]?.text ?? '';
});

/** Walk the shaped screen (`main#ss-root`) from its start with "next" until the phrase repeats; returns what was spoken. */
async function read(page: Page): Promise<string[]> {
  return page.evaluate(async (max) => {
    interface Virtual {
      start(options: { container: Element }): Promise<void>;
      next(): Promise<void>;
      stop(): Promise<void>;
      lastSpokenPhrase(): Promise<string>;
      spokenPhraseLog(): Promise<string[]>;
    }
    const virtual = (window as unknown as { __virtual: Virtual }).__virtual;
    await virtual.start({ container: document.querySelector('#ss-root') ?? document.body });
    let previous = '';
    for (let step = 0; step < max; step += 1) {
      await virtual.next();
      const phrase = await virtual.lastSpokenPhrase();
      if (phrase === previous) break;
      previous = phrase;
    }
    const log = await virtual.spokenPhraseLog();
    await virtual.stop();
    return log;
  }, STEPS_MAX);
}

const NAMELESS = /^(button|textbox|combobox|radio|checkbox|link|spinbutton)[, ]*$/i;

test('lean: the first screen has its h1 once and no nameless control; a refused Continue reads as a summary of links', async ({ page }) => {
  await page.addInitScript({ content: script });
  await openInMode(page, 'lean');
  const title = (await page.getByRole('heading', { level: 1 }).first().textContent())?.trim() ?? '';
  const screen = await read(page);
  expect(screen.length).toBeGreaterThan(2);
  expect(timesSaid(screen, new RegExp(`heading.*${escapeRe(title)}|${escapeRe(title)}.*heading`)), `"${title}" is read once, as a heading`).toBe(1);
  expect(screen.filter((phrase) => NAMELESS.test(phrase.trim())), 'no control is read without a name').toEqual([]);

  await page.getByRole('button', { name: BUTTON.primary }).click(); // nothing answered: refused
  await expect(page.getByRole('heading', { level: 2, name: errorSummaryTitle() })).toBeFocused();
  const refused = await read(page);
  expect(timesSaid(refused, errorSummaryTitle()), 'the summary heading is read once').toBe(1);
  expect(timesSaid(refused, /\blink\b/), 'its messages are read as links').toBeGreaterThanOrEqual(1);
});

test('lean: the review reads the price lines in order, the total last, and the locked term', async ({ page }) => {
  await page.addInitScript({ content: script });
  await openInMode(page, 'lean');
  await driveTo(page, 'book');
  const review = await read(page);
  const at = {
    room: firstSaid(review, amountRe(QUOTE.roomCost)),
    fee: firstSaid(review, amountRe(QUOTE.cleaningFee)),
    total: firstSaid(review, amountRe(QUOTE.total)),
    term: firstSaid(review, lockedTerm('T.nonRefundable')),
  };
  for (const [line, index] of Object.entries(at)) expect(index, `"${line}" is read`).toBeGreaterThanOrEqual(0);
  expect(at.room).toBeLessThan(at.fee);
  expect(at.fee).toBeLessThan(at.total);
});
