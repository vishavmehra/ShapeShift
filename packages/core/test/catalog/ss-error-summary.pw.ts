/**
 * ss-error-summary component tests. Contract: docs/flow.md §14 ("Error on submit: error summary
 * heading, summary lists fields with links"), docs/accessibility.md §4 (focus the summary; it is
 * not a live region) and the GOV.UK error summary pattern. Run: see playwright.config.ts.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

const TITLE = 'There is a problem';
const NAME_ERROR = 'Enter your full name.';
const DATE_ERROR = 'Choose an arrival date.';
const GUESTS_ERROR = 'Guests must be 1 or more.';

const ITEMS = [
  { text: NAME_ERROR, field: 'name' },
  { text: DATE_ERROR, field: 'arrival' },
  { text: GUESTS_ERROR, field: 'guests' },
] as const;

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Book your stay' } },
  { tag: 'ss-error-summary', attrs: { heading: TITLE }, props: { items: ITEMS } },
  { tag: 'ss-text', attrs: { id: 'name', label: 'Full name', name: 'guest_name', error: NAME_ERROR } },
  { tag: 'ss-date', attrs: { id: 'arrival', label: 'Arrival date', error: DATE_ERROR } },
  { tag: 'ss-stepper', attrs: { id: 'guests', label: 'Guests', min: '1', max: '6', error: GUESTS_ERROR } },
  { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: a level 2 heading, then a list of links', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-error-summary')).toMatchAriaSnapshot(`
    - heading "${TITLE}" [level=2]
    - list:
      - listitem:
        - link "${NAME_ERROR}"
      - listitem:
        - link "${DATE_ERROR}"
      - listitem:
        - link "${GUESTS_ERROR}"
  `);
});

test('markup: a heading, a list of native links to #field, no live region, no landmark', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const info = await page.locator('ss-error-summary').evaluate((host) => ({
    hrefs: [...host.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    // Accessibility budget (accessibility.md §4): at most two live regions per screen, and the
    // summary is not one of them. Focus moves to it; nothing is announced twice.
    live: host.querySelectorAll('[role="alert"], [role="status"], [role="log"], [aria-live]').length,
    landmarks: host.querySelectorAll('section, nav, aside, [role="region"], [role="alert"]').length,
    headings: [...host.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => h.tagName),
    hostRole: host.getAttribute('role'),
  }));
  expect(info).toEqual({
    hrefs: ['#name', '#arrival', '#guests'],
    live: 0,
    landmarks: 0,
    headings: ['H2'],
    hostRole: null,
  });
});

test('focus on show: the heading takes focus when the summary is mounted', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const heading = page.getByRole('heading', { name: TITLE });
  await expect(heading).toBeFocused();
  // Focusable by script only: not a tab stop.
  expect(await heading.getAttribute('tabindex')).toBe('-1');
});

test('Tab leaves the heading for the first link; the heading is not in the tab order', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // Safari leaves plain links out of the Tab order unless the person turns that on; the summary
  // links carry tabindex="0" so Tab reaches them in WebKit too (checked here).
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: NAME_ERROR })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: DATE_ERROR })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  // Back past the first link: the heading is skipped (tabindex -1), focus leaves the summary.
  await expect(page.getByRole('heading', { name: TITLE })).not.toBeFocused();
});

test('each link moves focus to its field, by mouse and by keyboard', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const targets = [
    { link: NAME_ERROR, field: page.getByRole('textbox', { name: 'Full name' }) },
    { link: DATE_ERROR, field: page.getByRole('combobox', { name: 'Day' }) },
    { link: GUESTS_ERROR, field: page.getByRole('spinbutton', { name: 'Guests' }) },
  ];
  for (const { link, field } of targets) {
    await page.getByRole('link', { name: link }).click();
    await expect(field).toBeFocused();
    // Default navigation is cancelled: no #fragment is added to the address.
    expect(await page.evaluate(() => window.location.hash)).toBe('');
  }
  for (const { link, field } of targets) {
    await page.getByRole('link', { name: link }).focus();
    await page.keyboard.press('Enter');
    await expect(field).toBeFocused();
  }
});

test('a link may name the native control (controlId) instead of the field element', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    const summary = document.querySelector('ss-error-summary');
    const stepper = document.querySelector('ss-stepper');
    if (summary === null || stepper === null) throw new Error('fixture missing');
    summary.items = [{ text: 'Guests must be 1 or more.', field: stepper.controlId }];
  });
  await page.getByRole('link', { name: GUESTS_ERROR }).click();
  await expect(page.getByRole('spinbutton', { name: 'Guests' })).toBeFocused();
});

test('a link whose field is gone does nothing and does not throw', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(() => {
    const summary = document.querySelector('ss-error-summary');
    if (summary === null) throw new Error('fixture missing');
    summary.items = [{ text: 'Something went wrong.', field: 'no-such-field' }];
  });
  await page.getByRole('link', { name: 'Something went wrong.' }).click();
  // Focus did not jump into any field. (It is not asserted on the link itself: Safari does not
  // focus a link on a mouse press.)
  expect(
    await page.evaluate(() => document.activeElement?.closest('ss-text, ss-date, ss-stepper') ?? null),
  ).toBeNull();
  expect(errors).toEqual([]);
});

test('every assignment of items is a show: the heading takes focus again', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.getByRole('link', { name: NAME_ERROR }).click();
  await expect(page.getByRole('textbox', { name: 'Full name' })).toBeFocused();
  // A second failed submit with the same errors still brings the person back to the summary.
  await page.evaluate((items) => {
    const summary = document.querySelector('ss-error-summary');
    if (summary === null) throw new Error('fixture missing');
    summary.items = items;
  }, ITEMS);
  await expect(page.getByRole('heading', { name: TITLE })).toBeFocused();
});

test('an empty list removes the summary and takes no focus', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.getByRole('link', { name: NAME_ERROR }).click();
  const after = await page.evaluate(() => {
    const summary = document.querySelector('ss-error-summary');
    if (summary === null) throw new Error('fixture missing');
    summary.items = [];
    return {
      children: summary.children.length,
      display: getComputedStyle(summary).display,
      active: document.activeElement?.tagName ?? null,
    };
  });
  expect(after).toEqual({ children: 0, display: 'none', active: 'INPUT' });
  await expect(page.getByRole('heading', { name: TITLE })).toHaveCount(0);
});

test('mounted without errors: nothing on the page, nothing focused', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Book your stay' } },
      { tag: 'ss-error-summary', attrs: { heading: TITLE } },
      { tag: 'ss-button', attrs: { label: 'Continue' } },
    ],
  });
  const state = await page.locator('ss-error-summary').evaluate((host) => ({
    children: host.children.length,
    display: getComputedStyle(host).display,
    active: document.activeElement === document.body,
  }));
  expect(state).toEqual({ children: 0, display: 'none', active: true });
});

test('host focus() focuses the heading', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.getByRole('link', { name: DATE_ERROR }).click();
  await page.evaluate(() => document.querySelector('ss-error-summary')?.focus());
  await expect(page.getByRole('heading', { name: TITLE })).toBeFocused();
});

test('heading text and link text can be changed in place (copy follows the locale)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    document.querySelector('ss-error-summary')?.setAttribute('heading', 'Kuch galat hai');
  });
  await expect(page.getByRole('heading', { name: 'Kuch galat hai' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: TITLE })).toHaveCount(0);
});

for (const mode of MODES) {
  test(`look: error frame, icon, large link targets, ring on the focused heading (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const look = await page.locator('ss-error-summary').evaluate((host) => {
      const frame = host.firstElementChild;
      if (frame === null) throw new Error('no frame');
      const cs = getComputedStyle(frame);
      const root = getComputedStyle(document.documentElement);
      const danger = root.getPropertyValue('--ss-danger').trim();
      const probe = document.createElement('span');
      probe.style.color = danger;
      document.body.append(probe);
      const dangerRgb = getComputedStyle(probe).color;
      probe.remove();
      const link = host.querySelector('a');
      return {
        borderWidth: parseFloat(cs.borderTopWidth),
        borderStyle: cs.borderTopStyle,
        borderColor: cs.borderTopColor,
        dangerRgb,
        baseBorder: parseFloat(root.getPropertyValue('--ss-border-width')),
        linkHeight: link?.getBoundingClientRect().height ?? 0,
        icon: host.querySelectorAll('svg[aria-hidden="true"]').length,
      };
    });
    expect(look.borderStyle).toBe('solid');
    expect(look.borderWidth).toBe(look.baseBorder * 3); // same 3x frame as a field in error
    expect(look.borderColor).toBe(look.dangerRgb);
    expect(look.linkHeight).toBeGreaterThanOrEqual(EXPECTED[mode].target); // SC 2.5.8, A11Y 5.1
    expect(look.icon).toBeGreaterThanOrEqual(1); // not colour alone (SC 1.4.1)

    // Focus was moved by script (no keyboard involved), and the ring must still show.
    const ring = await readFocusRing(page.getByRole('heading', { name: TITLE }));
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);
  });
}

test('forced colours: the frame and the links stay visible', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const look = await page.locator('ss-error-summary').evaluate((host) => {
    const frame = host.firstElementChild;
    const link = host.querySelector('a');
    if (frame === null || link === null) throw new Error('missing');
    const cs = getComputedStyle(frame);
    return {
      style: cs.borderTopStyle,
      width: parseFloat(cs.borderTopWidth),
      underline: getComputedStyle(link).textDecorationLine,
    };
  });
  expect(look.style).not.toBe('none');
  expect(look.width).toBeGreaterThanOrEqual(3);
  expect(look.underline).toContain('underline'); // links told apart without colour (SC 1.4.1)
});

test('text is inert: markup in the heading or a message is shown as text (R4)', async ({
  page,
}, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      { tag: 'ss-error-summary', attrs: { heading: hostile }, props: { items: [{ text: hostile, field: 'x' }] } },
    ],
  });
  await expect(page.locator('ss-error-summary h2')).toHaveText(hostile);
  await expect(page.locator('ss-error-summary a')).toHaveText(hostile);
  expect(await page.locator('ss-error-summary').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
