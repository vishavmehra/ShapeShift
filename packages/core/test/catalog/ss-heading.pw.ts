/**
 * ss-heading component tests. Contract: docs/flow.md §14 (step h1 is the focus target),
 * docs/accessibility.md §3 and §8B. Sizes: docs/assets.md §9A, docs/config-and-thresholds.md §5.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Choose your room' } },
  { tag: 'ss-heading', attrs: { level: '2', text: 'Garden room', id: 'room-garden' } },
  { tag: 'p', text: 'Ground floor, step-free entrance.' },
  { tag: 'ss-heading', attrs: { level: '3', text: 'Accessibility notes' } },
  { tag: 'ss-heading', attrs: { level: '4', text: 'Bathroom' } },
  { tag: 'ss-heading', attrs: { level: '5', text: 'Shower' } },
  { tag: 'ss-heading', attrs: { level: '6', text: 'Handrails' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: real headings with levels', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // VERIFY IN PLAYWRIGHT: toMatchAriaSnapshot exists (>= 1.49) and renders paragraph roles.
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Choose your room" [level=1]
    - heading "Garden room" [level=2]
    - paragraph: Ground floor, step-free entrance.
    - heading "Accessibility notes" [level=3]
    - heading "Bathroom" [level=4]
    - heading "Shower" [level=5]
    - heading "Handrails" [level=6]
  `);
});

test('markup: one native h1-h6 inside the host; only h1 is programmatically focusable', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const rows = await page.locator('ss-heading').evaluateAll((hosts) =>
    hosts.map((host) => ({
      children: host.children.length,
      tag: host.firstElementChild?.tagName ?? null,
      tabindex: host.firstElementChild?.getAttribute('tabindex') ?? null,
      role: host.firstElementChild?.getAttribute('role') ?? null,
      hostRole: host.getAttribute('role'),
    })),
  );
  expect(rows).toEqual([
    { children: 1, tag: 'H1', tabindex: '-1', role: null, hostRole: null },
    { children: 1, tag: 'H2', tabindex: null, role: null, hostRole: null },
    { children: 1, tag: 'H3', tabindex: null, role: null, hostRole: null },
    { children: 1, tag: 'H4', tabindex: null, role: null, hostRole: null },
    { children: 1, tag: 'H5', tabindex: null, role: null, hostRole: null },
    { children: 1, tag: 'H6', tabindex: null, role: null, hostRole: null },
  ]);
});

test('invalid or missing level falls back to h2; focus-target opts a heading in', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Title' } },
      { tag: 'ss-heading', attrs: { text: 'No level' } },
      { tag: 'ss-heading', attrs: { level: '0', text: 'Zero' } },
      { tag: 'ss-heading', attrs: { level: '7', text: 'Seven' } },
      { tag: 'ss-heading', attrs: { level: '2.5', text: 'Fraction' } },
      { tag: 'ss-heading', attrs: { level: 'x', text: 'Word' } },
      { tag: 'ss-heading', attrs: { level: '2', text: 'Dialog title', 'focus-target': '' } },
    ],
  });
  const rows = await page.locator('ss-heading').evaluateAll((hosts) =>
    hosts.map((h) => [h.firstElementChild?.tagName, h.firstElementChild?.getAttribute('tabindex')]),
  );
  expect(rows).toEqual([
    ['H1', '-1'],
    ['H2', null],
    ['H2', null],
    ['H2', null],
    ['H2', null],
    ['H2', null],
    ['H2', '-1'],
  ]);
});

test('focus: host.focus() lands on the h1 and shows the ring (flow.md §14)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    document.querySelector('ss-heading')?.focus();
  });
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toBeFocused();
  const ring = await readFocusRing(h1);
  expect(ring.focusVisible).toBe(true); // VERIFY IN BROWSER: script focus before any pointer use matches :focus-visible
  expect(ring.style).toBe('solid');
  expect(ring.width).toBe(`${EXPECTED.lean.ring}px`);
  expect(ring.color).toBe(ring.expectedColor);
  // Headings are never tab stops.
  await page.keyboard.press('Tab');
  await expect(h1).not.toBeFocused();
});

for (const mode of MODES) {
  test(`type scale: h1 and body sizes, line height (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const e = EXPECTED[mode];
    const sizes = await page.locator('ss-heading > *').evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        return { tag: el.tagName, size: cs.fontSize, lineHeight: cs.lineHeight, weight: cs.fontWeight };
      }),
    );
    for (const s of sizes) {
      const px = s.tag === 'H1' ? e.h1Px : e.textPx; // AS 9A h1; h2-h6 use the body size (PROPOSED)
      expect(s.size).toBe(`${px}px`);
      expect(parseFloat(s.lineHeight)).toBeCloseTo(px * e.lineHeight, 1);
      expect(Number(s.weight)).toBeGreaterThanOrEqual(600);
    }
  });
}

test('text is inert: markup in text is shown as text, never parsed (R4); live updates apply', async ({
  page,
}, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1">Room';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [{ tag: 'ss-heading', attrs: { level: '1', text: hostile } }],
  });
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(hostile);
  expect(await h1.evaluate((el) => el.children.length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);

  await page.evaluate(() => {
    const host = document.querySelector('ss-heading');
    if (host !== null) host.text = 'Your room';
  });
  await expect(h1).toHaveText('Your room');

  // Changing the level swaps the native element; the old one is gone.
  await page.evaluate(() => document.querySelector('ss-heading')?.setAttribute('level', '2'));
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Your room');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
});

test('host id works as an aria-describedby target (accessibility.md §8B)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Rooms' } },
      { tag: 'ss-heading', attrs: { level: '2', text: 'Garden room', id: 'room-garden' } },
      { tag: 'ss-button', attrs: { label: 'Choose Garden room', 'described-by': 'room-garden' } },
    ],
  });
  await expect(page.getByRole('button', { name: 'Choose Garden room', exact: true })).toHaveAccessibleDescription(
    'Garden room',
  );
});
