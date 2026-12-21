/**
 * The screen wrapper (`<div data-ss-screen>`, screen.css): the rhythm of a whole screen, as the
 * renderer produces it. The per-component specs mount bare elements inside the fixture's own
 * flex column; this one mounts the wrapper the product really shows, so a missing or broken wrapper
 * rule fails here. Spacing oracle: docs/config-and-thresholds.md §5 gap (EXPECTED[mode].gap); the
 * ratios are PROPOSED in tokens.css (--ss-stack-ratio 2: parts of a screen sit two gaps apart,
 * a heading and what it opens, and two buttons of one action, one gap apart).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, expectAxeClean, MODES, openFixture, reflowMatrix, rootToken } from './harness';

const screen = (...children: FixtureSpec[]): readonly FixtureSpec[] => [
  { tag: 'div', attrs: { 'data-ss-screen': '', lang: 'en' }, children },
];

const HEADING: FixtureSpec = { tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } };
const INTRO: FixtureSpec = { tag: 'ss-text-block', attrs: { text: 'We use this to confirm your booking.' } };
const NAME: FixtureSpec = { tag: 'ss-text', attrs: { label: 'Full name', name: 'n', required: '' } };
const EMAIL: FixtureSpec = { tag: 'ss-text', attrs: { label: 'Email address', name: 'e', type: 'email', required: '' } };
const STATUS: FixtureSpec = { tag: 'ss-status' };
const PRIMARY: FixtureSpec = { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } };
const BACK: FixtureSpec = { tag: 'ss-button', attrs: { label: 'Back' } };

const SPECS = screen(HEADING, INTRO, NAME, EMAIL, STATUS, PRIMARY, BACK);

axeMatrix(SPECS);
reflowMatrix(SPECS);

interface Edges {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

interface Parts {
  readonly screen: Edges;
  readonly heading: Edges;
  readonly intro: Edges;
  readonly name: Edges;
  readonly email: Edges;
  readonly emailInput: Edges;
  readonly status: Edges;
  readonly primary: Edges;
  readonly back: Edges;
}

/** Page rectangles of the parts of the screen, by name. A button is measured on its <button>. */
async function edges(page: Page): Promise<Parts> {
  return page.evaluate(() => {
    const box = (el: Element | null): Edges => {
      if (el === null) throw new Error('missing element');
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const buttons = [...document.querySelectorAll('ss-button > button')];
    const texts = [...document.querySelectorAll('ss-text')];
    return {
      screen: box(document.querySelector('[data-ss-screen]')),
      heading: box(document.querySelector('ss-heading')),
      intro: box(document.querySelector('ss-text-block')),
      name: box(texts[0] ?? null),
      email: box(texts[1] ?? null),
      emailInput: box(texts[1]?.querySelector('input') ?? null),
      status: box(document.querySelector('ss-status')),
      primary: box(buttons[0] ?? null),
      back: box(buttons[1] ?? null),
    };
  });
}

for (const mode of MODES) {
  const gap = EXPECTED[mode].gap;

  test(`rhythm: parts two gaps apart, heading and button group one gap (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, {
      mode,
      theme: 'light',
      specs: SPECS,
      viewport: { width: 1440, height: 900 },
    });
    const e = await edges(page);
    expect(e.intro.top - e.heading.bottom, 'heading to what it opens').toBeCloseTo(gap, 0);
    expect(e.name.top - e.intro.bottom, 'intro to first field').toBeCloseTo(gap * 2, 0);
    expect(e.email.top - e.name.bottom, 'field to field').toBeCloseTo(gap * 2, 0);
    // The empty live region sits between the last field and the first button: it adds no gap.
    expect(e.primary.top - e.email.bottom, 'last field to first button, empty status between').toBeCloseTo(gap * 2, 0);
    expect(e.back.top - e.primary.bottom, 'button to button').toBeCloseTo(gap, 0);
  });

  test(`the painted background has one gap of slack round the text, so axe can trust it (${mode})`, async ({
    page,
  }, testInfo) => {
    // axe takes a painted background only if it fully encompasses the text rectangles. A total flush
    // with the right edge sat 0.02 px outside in Firefox and came back "partially obscured" (D-122).
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS, viewport: { width: 1440, height: 900 } });
    const e = await edges(page);
    expect(e.heading.left - e.screen.left, 'left').toBeGreaterThanOrEqual(gap - 0.01);
    expect(e.screen.right - e.primary.right, 'right').toBeGreaterThanOrEqual(gap - 0.01);
    expect(e.heading.top - e.screen.top, 'top').toBeGreaterThanOrEqual(gap - 0.01);
    expect(e.screen.bottom - e.back.bottom, 'bottom').toBeGreaterThanOrEqual(gap - 0.01);
  });

  test(`an empty ss-status adds no gap but stays a live region; with a message it takes its place (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS, viewport: { width: 1440, height: 900 } });
    const region = page.locator('ss-status > [role="status"]');
    // Never display:none or hidden: a region that leaves the accessibility tree does not announce.
    expect(await region.evaluate((el) => getComputedStyle(el).display)).not.toBe('none');
    expect(await region.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
    expect(await region.evaluate((el) => el.closest('[hidden]') === null)).toBe(true);
    expect(await page.locator('ss-status').evaluate((el) => getComputedStyle(el).position)).toBe('absolute');

    await page.evaluate(() => {
      document.querySelector('ss-status')?.setAttribute('message', 'Your room is held for 10 minutes.');
    });
    await expect(region).toHaveText('Your room is held for 10 minutes.');
    const e = await edges(page);
    expect(await page.locator('ss-status').evaluate((el) => getComputedStyle(el).position)).toBe('static');
    expect(e.status.top - e.email.bottom, 'field to message').toBeCloseTo(gap * 2, 0);
    expect(e.primary.top - e.status.bottom, 'message to first button').toBeCloseTo(gap * 2, 0);
  });
}

test('one measure: a full-width button ends where the fields end (large and one-step); lean keeps content width', async ({
  page,
}, testInfo) => {
  for (const mode of MODES) {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS, viewport: { width: 1440, height: 900 } });
    const e = await edges(page);
    if (mode === 'lean') {
      // AS 9A: lean buttons are content + padding, not a bar across the column.
      expect(e.primary.right - e.primary.left, 'lean primary button narrower than the field').toBeLessThan(
        e.emailInput.right - e.emailInput.left,
      );
      expect(e.primary.left).toBeCloseTo(e.emailInput.left, 0);
    } else {
      expect(e.primary.right, `${mode}: primary right edge = field right edge`).toBeCloseTo(e.emailInput.right, 0);
      expect(e.back.right, `${mode}: secondary right edge = field right edge`).toBeCloseTo(e.emailInput.right, 0);
      expect(e.primary.left, `${mode}: left edges meet`).toBeCloseTo(e.emailInput.left, 0);
    }
    expect(e.primary.right, `${mode}: nothing sticks out of the screen column`).toBeLessThanOrEqual(e.screen.right + 0.5);
  }
});

test('review rows run the whole column in every group, however short their lines', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    viewport: { width: 1440, height: 900 },
    specs: screen({
      tag: 'ss-review',
      attrs: {},
      props: {
        groups: [
          { id: 'stay', lines: [{ term: 'Dates', value: '14 March to 16 March, 2 nights, 2 guests' }] },
          { id: 'guest', lines: [{ term: 'Name', value: 'Asha' }], label: 'your details', changeLabel: 'Change' },
        ],
      },
    }),
  });
  const widths = await page.locator('ss-review dl').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  expect(widths).toHaveLength(2);
  expect(widths[1]).toBeCloseTo(widths[0] ?? 0, 0);
});

test('the part-of line under the title is quieter than the body, and says so in words', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'large-simple',
    theme: 'light',
    specs: screen(HEADING, { tag: 'ss-text-block', attrs: { text: 'Part 2 of 3', 'data-ss-part': '' } }, NAME),
  });
  const colours = await page.evaluate(() => ({
    part: getComputedStyle(document.querySelector('ss-text-block[data-ss-part] > p') as Element).color,
    muted: (() => {
      const probe = document.createElement('span');
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--ss-muted');
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    })(),
  }));
  expect(colours.part).toBe(colours.muted);
  await expect(page.getByText('Part 2 of 3')).toBeVisible(); // the cue is text, never colour alone
});

// D-122. The tokens answer to the OS colour scheme, but the host page answers to itself. A dark OS
// with a light host used to give light catalog text on a light page: every token pair is measured
// against --ss-bg, so the screen has to paint --ss-bg itself.
for (const mode of MODES) {
  test(`dark OS on a light host page: the screen paints its own background, axe is clean (${mode})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openFixture(page, testInfo, { mode, specs: SPECS, viewport: { width: 1440, height: 900 } });
    // The host page keeps its own light colours whatever the OS says.
    await page.addStyleTag({ content: 'body { background: #ffffff; color: #1a1d21; }' });
    // The setup is real: no explicit theme, so the OS decides and the tokens are the dark ones.
    expect(await rootToken(page, '--ss-bg')).toBe('#121417');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)');
    expect(await page.locator('[data-ss-screen]').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      'rgb(18, 20, 23)', // #121417, the dark --ss-bg
    );
    await expectAxeClean(page);
  });
}
