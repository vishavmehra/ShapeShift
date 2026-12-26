/**
 * footer-strip (B15): the strip SHAPESHIFT puts after the screens (data-ss-footer: the Concierge, the head and voice controls)
 * is laid out by the site's CSS (sites/hotel/css/shaped.css, sites/taxi/css/site.css) with the engine's --ss-* tokens.
 *
 * What this proves, in three engines, at 390 and 1440 CSS px:
 *   - the strip is as wide as the screens and lines up with them (the defect was a full-width, flush-left strip)
 *   - nothing in it lies beyond the strip's edge or the window's, nothing is cut off, no two boxes overlap
 *   - the page does not scroll sideways, and the strip sits after the screens and before the page's own footer
 *   - the same holds in each mode, in the dark scheme, with the engine's high-contrast theme and under forced colours
 *
 * The hotel is the real shaped page (Site mode, the Concierge from the shell extension, put on the page at the network edge
 * until the shell registers it: tests/support/concierge-ext.ts). The taxi has no Site mode yet, so its strip is a stand-in:
 * the same elements the Concierge builds (core/src/concierge/panel.ts) as plain native elements inside the taxi's own page,
 * with the engine stylesheet and the mode attribute on <body> as core's applyLook writes them. It proves the CSS, not the shell.
 * A negative control gives the stand-in the old flush-left style and expects the check to report it.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { forcedColorsActive } from '../support/a11y';
import { BOOT_MS } from '../support/assistant';
import { putConciergeOnPage } from '../support/concierge-ext';
import { chooserButton, MODES, START_PATH, surface } from '../support/gate';
import { TODAY } from '../support/hotel';
import { SITE_URLS } from '../support/sites';

/** The first shaped screen waits for the live audit: twice BOOT_MS, as Firefox is slow to reach it on a busy machine. */
const FIRST_SCREEN = { timeout: BOOT_MS * 2 };
const WINDOWS = [
  { name: '390 px', width: 390, height: 844 },
  { name: '1440 px', width: 1440, height: 900 },
] as const;
type Size = (typeof WINDOWS)[number];

interface Layout {
  /** What was wrong, each with the element it is about. Empty when the strip is laid out well. */
  problems: string[];
  /** How many elements in the strip were looked at (a check that looked at nothing must not pass). */
  measured: number;
}

/** Runs in the page. Looks at the footer strip and the render root; says what is wrong with the strip's layout. */
function measureStrip(page: Page): Promise<Layout> {
  return page.evaluate((): Layout => {
    const problems: string[] = [];
    const strip = document.querySelector<HTMLElement>('[data-ss-footer]');
    const root = document.querySelector<HTMLElement>('#ss-root');
    if (!strip || !root) return { problems: ['there is no footer strip or no render root'], measured: 0 };
    const tag = (el: Element): string => `${el.localName}${el.id ? `#${el.id}` : ''}`;
    const box = strip.getBoundingClientRect();
    const rootBox = root.getBoundingClientRect();
    const wide = document.documentElement.clientWidth;

    if (document.documentElement.scrollWidth > wide + 1) problems.push('the page scrolls sideways');
    if (box.left < -1 || box.right > wide + 1) problems.push('the strip lies beyond the window');
    if (Math.abs(box.left - rootBox.left) > 1 || Math.abs(box.width - rootBox.width) > 1) {
      problems.push(`the strip (${Math.round(box.left)}, ${Math.round(box.width)}) does not line up with the screens (${Math.round(rootBox.left)}, ${Math.round(rootBox.width)})`);
    }
    if (parseFloat(getComputedStyle(strip).borderTopWidth) <= 0) problems.push('the strip has no rule above it: the stylesheet did not reach it');
    if (box.top < rootBox.bottom - 1) problems.push('the strip is not after the screens');
    const pageFooter = document.querySelector('.site-footer');
    if (pageFooter && box.bottom > pageFooter.getBoundingClientRect().top + 1) problems.push("the strip is not before the page's footer");

    const shown = [...strip.querySelectorAll<HTMLElement>('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden';
    });
    for (const el of [strip, ...shown]) {
      const r = el.getBoundingClientRect();
      if (el !== strip && (r.left < box.left - 1 || r.right > box.right + 1)) problems.push(`${tag(el)} lies beyond the strip's edge`);
      const cs = getComputedStyle(el);
      const hidesX = ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const hidesY = ['hidden', 'clip'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (hidesX || hidesY) problems.push(`${tag(el)} cuts its content off`);
    }
    // Two boxes side by side or one above the other, never one on the other: compare the children of every parent in the strip.
    for (const parent of [strip, ...shown]) {
      const kids = [...parent.children].filter((k): k is HTMLElement => shown.includes(k as HTMLElement) && getComputedStyle(k).position !== 'absolute');
      for (let a = 0; a < kids.length; a += 1) {
        for (let b = a + 1; b < kids.length; b += 1) {
          const p = kids[a]!.getBoundingClientRect();
          const q = kids[b]!.getBoundingClientRect();
          const across = Math.min(p.right, q.right) - Math.max(p.left, q.left);
          const down = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (across > 1 && down > 1) problems.push(`${tag(kids[a]!)} and ${tag(kids[b]!)} overlap`);
        }
      }
    }
    return { problems: [...new Set(problems)], measured: shown.length };
  });
}

async function expectLaidOut(page: Page): Promise<void> {
  const layout = await measureStrip(page);
  expect(layout.measured, 'the strip had something in it to measure').toBeGreaterThan(4);
  expect(layout.problems).toEqual([]);
}

// ---- The hotel: the real shaped page ---------------------------------------------------------------------------------------

/** The original page, then Site mode in `mode` with the first screen and the Concierge up, in a window of the given size. */
async function openShaped(page: Page, mode: (typeof MODES)[number], size: Size): Promise<void> {
  await page.setViewportSize({ width: size.width, height: size.height });
  await putConciergeOnPage(page);
  await page.clock.install({ time: new Date(TODAY) });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await chooserButton(page, mode).click();
  await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible(FIRST_SCREEN);
  await expect(page.locator('[data-ss-footer] [data-ss-concierge]')).toBeVisible(FIRST_SCREEN);
}

test.describe('hotel: the footer strip on the shaped page', () => {
  for (const mode of MODES) {
    for (const size of WINDOWS) {
      test(`${mode}, ${size.name}: aligned with the screens, inside the window, nothing cut off or overlapping`, async ({ page }) => {
        test.slow();
        await openShaped(page, mode, size);
        await expectLaidOut(page);
      });
    }
  }

  test.describe('dark scheme', () => {
    test.use({ colorScheme: 'dark' });
    test('lean, 390 px: the same holds', async ({ page }) => {
      test.slow();
      await openShaped(page, 'lean', WINDOWS[0]);
      await expectLaidOut(page);
    });
  });

  test('lean, 390 px, high-contrast theme: the same holds', async ({ page }) => {
    test.slow();
    await openShaped(page, 'lean', WINDOWS[0]);
    // VERIFY IN BROWSER: the shell writes data-ss-theme="high-contrast" on <body> for a visitor who asked for it (shell/modes.ts); here it is set by hand.
    await page.evaluate(() => document.body.setAttribute('data-ss-theme', 'high-contrast'));
    await expectLaidOut(page);
  });

  test('lean, 390 px, forced colours: the same holds', async ({ page }) => {
    test.slow();
    await page.emulateMedia({ forcedColors: 'active' });
    await openShaped(page, 'lean', WINDOWS[0]);
    expect(await forcedColorsActive(page), 'this engine honours forced-colors emulation').toBe(true);
    await expectLaidOut(page);
  });
});

// ---- The taxi: a stand-in strip, until it has a Site mode -------------------------------------------------------------------

const LONG_WORD = 'https://harbour-taxis.example/a-very-long-address-with-no-space-in-it-at-all-1234567890';

/** What the Concierge builds (core/src/concierge/panel.ts), as native elements, in a strip after a render root. */
async function putStripOnTaxiPage(page: Page, mode: (typeof MODES)[number]): Promise<void> {
  await page.addStyleTag({ url: 'shapeshift/shapeshift.css' });
  await page.evaluate(
    ({ modeName, longWord }) => {
      document.body.setAttribute('data-ss-mode', modeName);
      const el = <K extends keyof HTMLElementTagNameMap>(name: K, text?: string, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] => {
        const made = document.createElement(name);
        if (text !== undefined) made.textContent = text;
        for (const [key, value] of Object.entries(attrs)) made.setAttribute(key, value);
        return made;
      };
      const screens = el('div', undefined, { id: 'ss-root', class: 'wrap' });
      screens.append(el('h1', 'A screen'), el('p', 'The screens SHAPESHIFT draws sit here.'));
      const label = el('label', 'Ask a question', { for: 'stand-in-question' });
      const input = el('input', undefined, { id: 'stand-in-question', type: 'text', name: 'question' });
      const concierge = el('section', undefined, { 'data-ss-concierge': '' });
      concierge.append(
        el('h2', 'Ask a question'),
        label,
        input,
        el('button', 'Ask'),
        el('p', 'This answer was checked against what the site said, and one sentence was left out.', { 'data-ss-notice': '' }),
        el('div', `You asked about ${longWord}. The answer is here.`, { role: 'log', 'aria-label': 'Answers' }),
      );
      const host = el('div', undefined, { 'data-ss-concierge-host': '' });
      host.append(concierge);
      const strip = el('div', undefined, { 'data-ss-footer': '' });
      strip.append(host, el('button', 'Head control'), el('button', 'Voice control'));
      const pageFooter = document.querySelector('.site-footer');
      if (pageFooter) pageFooter.before(screens, strip);
      else document.body.append(screens, strip);
    },
    { modeName: mode, longWord: LONG_WORD },
  );
}

test.describe('taxi: the footer strip (a stand-in: the taxi has no Site mode yet)', () => {
  test.use({ baseURL: SITE_URLS.taxi });

  for (const mode of MODES) {
    for (const size of WINDOWS) {
      test(`${mode}, ${size.name}: aligned with the screens, inside the window, nothing cut off or overlapping`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto('index.html', { waitUntil: 'networkidle' });
        await putStripOnTaxiPage(page, mode);
        await expectLaidOut(page);
      });
    }
  }

  test('negative control: a strip without the site rules (full width, flush left, no rule) is reported', async ({ page }) => {
    await page.setViewportSize({ width: WINDOWS[1].width, height: WINDOWS[1].height });
    await page.goto('index.html', { waitUntil: 'networkidle' });
    await putStripOnTaxiPage(page, 'lean');
    await page.locator('[data-ss-footer]').evaluate((strip) => {
      (strip as HTMLElement).style.cssText = 'width: auto; margin: 0; border: 0;';
    });
    const layout = await measureStrip(page);
    expect(layout.problems.join(' | ')).toMatch(/does not line up with the screens/);
    expect(layout.problems.join(' | ')).toMatch(/has no rule above it/);
  });
});
