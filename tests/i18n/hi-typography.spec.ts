/**
 * Hindi typography (roadmap T-619): Devanagari needs a line-height of at least 1.6 (docs/config-and-thresholds.md,
 * `--ss-line-height`; WCAG 1.4.12 asks 1.5 for any text), because its marks sit above and below the line.
 * Lean is 1.5 for Latin text, so the catalog stylesheet has a `:lang(hi)` rule that lifts it to 1.6 in every
 * mode (packages/core/src/catalog/tokens.css). The screen the renderer makes carries the language of its words
 * (`lang` on `[data-ss-screen]`), and the shell also puts it on the render root; either one is enough.
 * Measured on the real catalog in Chromium, Firefox and WebKit: each text-bearing element of a Hindi screen in
 * lean, large-simple and one-step, and a control with English text, which must stay at 1.5 in lean.
 * Run: npm run test:i18n
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { asPlan, base, fixtureUrl, heading, run } from './support';

test.beforeEach(async ({ page }, info) => {
  await page.goto(fixtureUrl(info.project.testDir));
});

const MODES = ['lean', 'large-simple', 'one-step'] as const;
const MIN_RATIO = 1.6;
/** A browser may round the used line height to a whole or half pixel: allow half a pixel of the line. */
const ROUNDING_PX = 0.5;

const dates = asPlan({
  ...base, step: 'dates', class: 'C3',
  nodes: [
    heading('step.dates.title'),
    { c: 'ss-date', label: 'step.dates.title', hint: 'step.dates.hint', bind: { field: 'checkIn' } },
    { c: 'ss-stepper', label: 'step.guests.title', min: 1, max: 4, bind: { field: 'guests' } },
    { c: 'ss-button', label: 'action.next.label', variant: 'primary', bind: { action: '$flow.next' } },
  ],
});

interface Measured { readonly tag: string; readonly text: string; readonly lineHeightPx: number; readonly fontPx: number }

/** Every element of the render root with text of its own (not the options of a select: a browser draws those). */
const measure = (page: Page, mode: string, lang: string): Promise<Measured[]> =>
  page.evaluate(([m, l]) => {
    const root = document.getElementById('ss-root') as HTMLElement;
    root.setAttribute('data-ss-mode', m ?? '');
    root.setAttribute('lang', l ?? '');
    const out: Measured[] = [];
    const walk = (el: Element): void => {
      const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
      if (own && el.tagName !== 'OPTION') {
        const cs = getComputedStyle(el);
        out.push({ tag: el.tagName.toLowerCase(), text: (el.textContent ?? '').trim().slice(0, 24), lineHeightPx: parseFloat(cs.lineHeight), fontPx: parseFloat(cs.fontSize) });
      }
      for (const child of Array.from(el.children)) walk(child);
    };
    walk(root);
    return out;
  }, [mode, lang]);

for (const mode of MODES) {
  test(`Hindi in ${mode}: every text on the screen has a line height of at least 1.6 times its font size`, async ({ page }) => {
    const out = await run(page, { plan: dates, data: {}, generation: 1 });
    expect(out.errors).toEqual([]);
    expect(out.outcome).toBe('committed');
    const rows = await measure(page, mode, 'hi-IN');
    expect(rows.length, 'the screen has headings, labels, hints and buttons').toBeGreaterThan(8);
    expect(rows.map((r) => r.text).join(' ')).toMatch(/\p{Script=Devanagari}/u);
    for (const r of rows) {
      expect(Number.isFinite(r.lineHeightPx), `${r.tag} "${r.text}" has a number for its line height, not "normal"`).toBe(true);
      expect(r.lineHeightPx + ROUNDING_PX, `${r.tag} "${r.text}": ${r.lineHeightPx}px on ${r.fontPx}px`).toBeGreaterThanOrEqual(MIN_RATIO * r.fontPx);
    }
  });
}

test('the rule is for Hindi only: English text stays at 1.5 in lean, Hindi in lean gets 1.6, in a Hindi page', async ({ page }) => {
  // Two stand-in screens on the same page (whose <html> says lang="hi"), each carrying its own language and the lean mode, as the shell sets them.
  const lineHeight = (lang: string): Promise<string> =>
    page.evaluate((l) => {
      const holder = document.createElement('div');
      holder.setAttribute('data-ss-mode', 'lean');
      holder.setAttribute('lang', l);
      const screen = document.createElement('div');
      screen.setAttribute('data-ss-screen', '');
      screen.setAttribute('lang', l);
      screen.textContent = l;
      holder.append(screen);
      document.body.append(holder);
      const value = getComputedStyle(screen).getPropertyValue('--ss-line-height').trim();
      holder.remove();
      return value;
    }, lang);
  expect(await lineHeight('en-IN')).toBe('1.5');
  expect(await lineHeight('en')).toBe('1.5');
  expect(await lineHeight('hi')).toBe('1.6');
  expect(await lineHeight('hi-IN')).toBe('1.6');
});

test('the Devanagari faces come from the system stack: no web font is loaded (hosting rule: no third-party fetch)', async ({ page }) => {
  await run(page, { plan: dates, data: {}, generation: 1 });
  const { fonts, family } = await page.evaluate(() => ({
    fonts: document.fonts.size,
    family: getComputedStyle(document.querySelector('[data-ss-screen]') as Element).fontFamily,
  }));
  expect(fonts).toBe(0);
  expect(family).toMatch(/Noto Sans Devanagari/);
  expect(family).toMatch(/Nirmala UI/);
});
