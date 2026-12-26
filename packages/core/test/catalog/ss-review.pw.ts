/**
 * ss-review component tests. Contract: docs/accessibility.md §5.7, invariant I8 (every line
 * is shown), assets.md §4A.6 (the wireframe is the data below), flow.md §14 (focus).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

interface Line {
  term: string;
  value: string;
  kind?: 'text' | 'price' | 'total';
}

// assets.md §4A.6, one line per row. Prices carry their currency in the text.
const STAY: Line[] = [
  { term: 'Room', value: 'Garden room' },
  { term: 'Dates', value: '14 March to 16 March, 2 nights, 2 guests' },
  { term: 'Room cost', value: '₹8,400', kind: 'price' },
  { term: 'Cleaning fee', value: '₹600', kind: 'price' },
  { term: 'Total', value: '₹9,000', kind: 'total' },
  { term: 'Cancellation', value: 'Non-refundable' },
  { term: 'Taxes', value: 'Included' },
];
const GUEST: Line[] = [
  { term: 'Name', value: 'Asha Verma' },
  { term: 'Email', value: 'asha@example.com' },
];
const GROUPS = [
  { id: 'stay', lines: STAY },
  { id: 'guest', lines: GUEST, changeLabel: 'Change name and email' },
];

const review = (props: unknown, attrs: Record<string, string> = { heading: 'Check everything' }): FixtureSpec => ({
  tag: 'ss-review',
  attrs,
  props: { groups: props },
});

const SPECS: readonly FixtureSpec[] = [
  review(GROUPS),
  { tag: 'ss-button', attrs: { label: 'Book Garden room', variant: 'primary' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

const texts = (page: Page, selector: string): Promise<string[]> =>
  page.locator(selector).evaluateAll((els) => els.map((el) => el.textContent ?? ''));

test('accessibility tree: heading, then every term and value, then the change button', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // VERIFY IN PLAYWRIGHT: dl/dt/dd map to list/term/definition roles in the Chromium snapshot.
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Check everything" [level=1]
    - term: Room
    - definition: Garden room
    - term: Dates
    - definition: 14 March to 16 March, 2 nights, 2 guests
    - term: Room cost
    - definition: ₹8,400
    - term: Cleaning fee
    - definition: ₹600
    - term: Total
    - definition: ₹9,000
    - term: Cancellation
    - definition: Non-refundable
    - term: Taxes
    - definition: Included
    - term: Name
    - definition: Asha Verma
    - term: Email
    - definition: asha@example.com
    - button "Change name and email"
    - button "Book Garden room"
  `);
});

for (const mode of MODES) {
  test(`I8: every line is in the page, visible, in order, unclipped (${mode}, 320 px)`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, {
      mode,
      theme: 'light',
      specs: SPECS,
      viewport: { width: 320, height: 640 },
    });
    const all = [...STAY, ...GUEST];
    expect(await texts(page, 'ss-review dt')).toEqual(all.map((l) => l.term));
    expect(await texts(page, 'ss-review dd')).toEqual(all.map((l) => l.value));
    const rows = await page.locator('ss-review .ss-line').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const clipped = [...el.children].some(
          (c) => c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1,
        );
        return { w: r.width, h: r.height, visibility: cs.visibility, display: cs.display, clipped };
      }),
    );
    expect(rows).toHaveLength(all.length);
    for (const row of rows) {
      expect(row.w).toBeGreaterThan(0);
      expect(row.h).toBeGreaterThan(0);
      expect(row.visibility).toBe('visible');
      expect(row.display).not.toBe('none');
      expect(row.clipped).toBe(false);
    }
  });
}

test('I8: a long review keeps all 60 lines and a long value is wrapped, not cut', async ({
  page,
}, testInfo) => {
  const long: Line[] = Array.from({ length: 60 }, (_, i) => ({
    term: `Line ${String(i + 1)}`,
    value: i === 7 ? 'x'.repeat(120) : `₹${String(i + 1)},000`,
    kind: i % 2 === 0 ? ('price' as const) : ('text' as const),
  }));
  await openFixture(page, testInfo, {
    mode: 'large-simple',
    theme: 'light',
    specs: [review([{ id: 'many', lines: long }])],
    viewport: { width: 320, height: 640 },
  });
  expect(await texts(page, 'ss-review dt')).toEqual(long.map((l) => l.term));
  expect(await texts(page, 'ss-review dd')).toEqual(long.map((l) => l.value));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('prices are text with a currency; the total differs by weight and rule, not colour', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const price = (name: string) =>
    page.locator('ss-review .ss-line', { has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) });
  for (const [name, text] of [
    ['Room cost', '₹8,400'],
    ['Cleaning fee', '₹600'],
    ['Total', '₹9,000'],
  ] as const) {
    await expect(price(name).locator('dd')).toHaveText(text);
    await expect(price(name).locator('dd')).toHaveText(/^₹/);
  }
  const style = (name: string) =>
    price(name).evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        weight: Number(cs.fontWeight),
        top: Number.parseFloat(cs.borderTopWidth),
        topStyle: cs.borderTopStyle,
        color: cs.color,
      };
    });
  const total = await style('Total');
  const fee = await style('Cleaning fee');
  expect(total.weight).toBeGreaterThanOrEqual(700);
  expect(fee.weight).toBeLessThan(700);
  expect(total.topStyle).toBe('solid');
  expect(total.top).toBeGreaterThan(fee.top);
  expect(total.color).toBe(fee.color); // same text colour: the difference is not colour
});

test('change button: named by its visible text, reports its group, works with Enter and Space', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssFixture.listen('ss-review-change'));
  const change = page.getByRole('button', { name: 'Change name and email', exact: true });
  await change.click();
  await change.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual([
    'ss-review-change:{"group":"guest"}',
    'ss-review-change:{"group":"guest"}',
    'ss-review-change:{"group":"guest"}',
  ]);
  // A group without changeLabel has no button.
  expect(await page.getByRole('button').count()).toBe(2);
});

test('change button sits right after its own group and is a full-size target with a ring', async ({
  page,
}, testInfo) => {
  for (const mode of MODES) {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const order = await page.locator('ss-review .ss-review-group').evaluateAll((groups) =>
      groups.map((g) => [...g.children].map((c) => c.tagName.toLowerCase())),
    );
    expect(order).toEqual([['dl'], ['dl', 'ss-button']]);
    const change = page.getByRole('button', { name: 'Change name and email' });
    const box = await change.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    await page.keyboard.press('Tab'); // heading is not a tab stop; first stop is the change button
    await expect(change).toBeFocused();
    const ring = await readFocusRing(change);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${String(EXPECTED[mode].ring)}px`);
    expect(ring.color).toBe(ring.expectedColor);
  }
});

test('focus() goes to the h1 (flow.md §14); the h1 is not a tab stop', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => document.querySelector('ss-review')?.focus());
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('tabindex'))).toBe('-1');
});

test('without a heading attribute there is no h1 (the plan supplies its own)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [review(GROUPS, {})] });
  expect(await page.locator('h1').count()).toBe(0);
  await expect(page.locator('ss-review dt')).toHaveCount(STAY.length + GUEST.length);
});

test('assigning groups again replaces the review completely', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    const el = document.querySelector('ss-review');
    if (el !== null) el.groups = [{ id: 'one', lines: [{ term: 'Only', value: 'One' }] }];
  });
  expect(await texts(page, 'ss-review dt')).toEqual(['Only']);
  expect(await page.getByRole('button', { name: 'Change name and email' }).count()).toBe(0);
});

test('markup in a value is shown as characters and never runs (R4)', async ({ page }, testInfo) => {
  const evil = '<img src=x onerror="window.name=\'pwned\'"><script>window.name="pwned"</script>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [review([{ id: 'a', lines: [{ term: '<b>Name</b>', value: evil }] }])],
  });
  expect(await texts(page, 'ss-review dd')).toEqual([evil]);
  expect(await texts(page, 'ss-review dt')).toEqual(['<b>Name</b>']);
  expect(await page.locator('ss-review img, ss-review script, ss-review b').count()).toBe(0);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.name)).toBe('');
});

test('two groups give two different Change names: the group label is part of the name (D-84)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      review([
        { id: 'stay', label: 'Stay details', lines: STAY, changeLabel: 'Change' },
        { id: 'guest', label: 'Guest details', lines: GUEST, changeLabel: 'Change' },
        { id: 'extras', lines: GUEST, changeLabel: 'Change' }, // no group label: the generic fallback
      ]),
    ],
  });
  const names = await page.getByRole('button').evaluateAll((els) => els.map((el) => el.textContent));
  expect(names).toEqual(['Change Stay details', 'Change Guest details', 'Change']);
  // The visible text is the whole name (WCAG 2.5.3), and the event still says which group.
  await page.evaluate(() => {
    (window as unknown as { seen: string[] }).seen = [];
    document.addEventListener('ss-review-change', (e) =>
      (window as unknown as { seen: string[] }).seen.push((e as CustomEvent<{ group: string }>).detail.group),
    );
  });
  await page.getByRole('button', { name: 'Change Guest details', exact: true }).click();
  await page.getByRole('button', { name: 'Change Stay details', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['guest', 'stay']);
});

// T-241 (b6b, written 2026-12-25, not run): SC 2.4.10 Section headings, accessibility.md §9A. A group with a name is a section and has its own
// level-2 heading under the screen's one h1; before this the label only named the Change button, so a review of three groups ran together.
const NAMED = [
  { id: 'stay', label: 'Your stay', lines: STAY, changeLabel: 'Change' },
  { id: 'guest', label: 'Your details', lines: GUEST, changeLabel: 'Change' },
];
const NAMED_SPECS: readonly FixtureSpec[] = [review(NAMED), { tag: 'ss-button', attrs: { label: 'Book Garden room', variant: 'primary' } }];

axeMatrix(NAMED_SPECS, undefined, 'named groups'); // heading-order: the h1 then the h2s
reflowMatrix(NAMED_SPECS, undefined, 'named groups');

test('each named group has a level-2 heading before its own lines; the screen keeps one h1; an unnamed group has no heading (SC 2.4.10)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'one-step',
    theme: 'light',
    specs: [review([...NAMED, { id: 'extras', lines: GUEST }])],
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(['Check everything']);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Your stay', 'Your details']);
  const order = await page.locator('ss-review .ss-review-group').evaluateAll((groups) =>
    groups.map((g) => Array.from(g.children).map((c) => c.tagName.toLowerCase())),
  );
  expect(order, 'heading, lines, change button; the unnamed group has no heading').toEqual([
    ['ss-heading', 'dl', 'ss-button'],
    ['ss-heading', 'dl', 'ss-button'],
    ['dl'],
  ]);
});

test('the group heading is plain text from the label, never markup (R4), and takes no focus', async ({ page }, testInfo) => {
  const evil = '<img src=x onerror="window.name=1">';
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [review([{ id: 'a', label: evil, lines: GUEST }])] });
  expect(await texts(page, 'ss-review h2')).toEqual([evil]);
  expect(await page.locator('ss-review img').count()).toBe(0);
  expect(await page.locator('ss-review h2').evaluate((h) => h.hasAttribute('tabindex')), 'only the screen h1 takes focus on a screen change').toBe(false);
});
