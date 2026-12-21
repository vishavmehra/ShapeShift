/**
 * ss-choice-cards component tests. Contract: docs/accessibility.md §5.2 and §8B (+ §3.2, §9A).
 * Run: see playwright.config.ts. `items` is a property, so each test mounts, then sets it.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { EXPECTED, MODES, openFixture, readFocusRing } from './harness';
import { fieldsAxeMatrix, fieldsReflowMatrix, useFieldComponents } from './ss-fields-shim';
import type { Setup } from './ss-fields-shim';
import type { ChoiceCard } from '../../src/catalog/ss-choice-cards';

useFieldComponents();

const CARDS: readonly ChoiceCard[] = [
  {
    value: 'garden',
    title: 'Garden room',
    lines: ['4,200 rupees a night. Breakfast included.', 'Ground floor, step-free entrance.'],
    button: 'Choose Garden room',
  },
  {
    value: 'sea',
    title: 'Sea view room',
    lines: ['5,800 rupees a night. Breakfast included.'],
    button: 'Choose Sea view room',
  },
  {
    value: 'suite',
    title: 'Harbour suite',
    lines: ['9,500 rupees a night. Non-refundable.', 'Lift access to the second floor.'],
    button: 'Choose Harbour suite',
  },
];

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { id: 'rooms-h', level: '1', text: 'Three rooms are free' } },
  { tag: 'ss-choice-cards', attrs: { 'labelled-by': 'rooms-h' } },
];

const setup: Setup = (page) =>
  page.evaluate((cards) => {
    const host = document.querySelector('ss-choice-cards');
    if (host !== null) host.items = cards;
  }, CARDS);

async function open(
  page: Parameters<Setup>[0],
  testInfo: Parameters<typeof openFixture>[1],
  mode: (typeof MODES)[number],
): Promise<void> {
  await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
  await setup(page);
}

fieldsAxeMatrix(SPECS, setup);
fieldsReflowMatrix(SPECS, setup);

test('accessibility tree: named list of items, each a heading, details and one button', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Three rooms are free" [level=1]
    - list "Three rooms are free":
      - listitem:
        - heading "Garden room" [level=2]
        - paragraph: 4,200 rupees a night. Breakfast included.
        - paragraph: Ground floor, step-free entrance.
        - button "Choose Garden room"
      - listitem:
        - heading "Sea view room" [level=2]
        - paragraph: 5,800 rupees a night. Breakfast included.
        - button "Choose Sea view room"
      - listitem:
        - heading "Harbour suite" [level=2]
        - paragraph: 9,500 rupees a night. Non-refundable.
        - paragraph: Lift access to the second floor.
        - button "Choose Harbour suite"
  `);
  // §8B: the name stays short for voice control; the heading is the description for screen readers.
  await expect(page.getByRole('button', { name: 'Choose Garden room' })).toHaveAccessibleDescription('Garden room');
  await expect(page.getByRole('button', { name: 'Choose Harbour suite' })).toHaveAccessibleDescription('Harbour suite');
});

test('markup: ul of li, one real button per card, the card itself is not interactive', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const info = await page.locator('ss-choice-cards').evaluate((host) => {
    const items = [...host.querySelectorAll('li')];
    return {
      lists: host.querySelectorAll('ul').length,
      items: items.length,
      buttons: items.map((li) => li.querySelectorAll('button').length),
      headings: items.map((li) => li.querySelector('h2')?.textContent),
      nestedInteractive: host.querySelectorAll('li a, li input, li select, li textarea, li [tabindex]').length,
      liRoles: items.map((li) => li.getAttribute('role') ?? li.getAttribute('tabindex') ?? li.onclick),
    };
  });
  expect(info).toEqual({
    lists: 1,
    items: 3,
    buttons: [1, 1, 1],
    headings: ['Garden room', 'Sea view room', 'Harbour suite'],
    nestedInteractive: 0,
    liRoles: [null, null, null],
  });
});

for (const mode of MODES) {
  test(`keyboard: Tab between the buttons, Enter and Space choose, focus ring, size (${mode})`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, mode);
    await page.evaluate(() => {
      const w = window as unknown as { chosen: string[] };
      w.chosen = [];
      document.querySelector('main')?.addEventListener('ss-choose', (e) => {
        w.chosen.push((e as CustomEvent<{ value: string }>).detail.value);
      });
    });
    const garden = page.getByRole('button', { name: 'Choose Garden room' });
    const sea = page.getByRole('button', { name: 'Choose Sea view room' });
    const suite = page.getByRole('button', { name: 'Choose Harbour suite' });

    await page.keyboard.press('Tab');
    await expect(garden).toBeFocused();
    const ring = await readFocusRing(garden);
    expect(ring.focusVisible).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(sea).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(suite).toBeFocused();
    // Nothing else on the screen is a tab stop: exactly the three buttons.
    expect(
      await page.locator('main').evaluate(
        (m) => m.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])').length,
      ),
    ).toBe(3);
    expect(await page.evaluate(() => (window as unknown as { chosen: string[] }).chosen)).toEqual([
      'garden',
      'sea',
    ]);

    // A11Y 5.1 / CT 5: button height >= --ss-target in every mode.
    for (const button of [garden, sea, suite]) {
      const box = await button.boundingBox();
      if (box === null) throw new Error('missing bounding box');
      expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    }
  });

  test(`layout: ${mode === 'lean' ? 'a list with rules, not cards' : 'one-column cards, padding = gap'} (${mode})`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, mode);
    const items = await page.locator('ss-choice-cards li').evaluateAll((lis) =>
      lis.map((li) => {
        const cs = getComputedStyle(li);
        const r = li.getBoundingClientRect();
        return {
          box: cs.borderTopWidth,
          rule: cs.borderTopWidth,
          pad: cs.paddingLeft,
          left: Math.round(r.left),
          top: r.top,
          bottom: r.bottom,
        };
      }),
    );
    const [a, b, c] = items;
    if (a === undefined || b === undefined || c === undefined) throw new Error('missing cards');
    expect(new Set(items.map((i) => i.left)).size).toBe(1); // one column
    expect(Math.round(b.top - a.bottom)).toBe(EXPECTED[mode].gap); // CT 5 gap between targets
    if (mode === 'lean') {
      // AS 9A: "Card: not used (list)": the first row has no box, later rows a 1 px rule on top.
      expect([a.box, b.box, c.box]).toEqual(['0px', '1px', '1px']);
      expect(a.pad).toBe('0px');
    } else {
      // AS 9A: 1 px border, 16 px (large and simple) or 24 px (one step) padding.
      expect(items.map((i) => i.box)).toEqual(['1px', '1px', '1px']);
      expect(items.map((i) => i.pad)).toEqual(Array(3).fill(`${EXPECTED[mode].gap}px`));
    }
  });
}

test('a card is not a click target: clicking its text or heading chooses nothing', async ({ page }, testInfo) => {
  await open(page, testInfo, 'large-simple');
  await page.evaluate(() => {
    const w = window as unknown as { chosen: string[] };
    w.chosen = [];
    document.querySelector('main')?.addEventListener('ss-choose', (e) => {
      w.chosen.push((e as CustomEvent<{ value: string }>).detail.value);
    });
  });
  await page.getByRole('heading', { name: 'Garden room' }).click();
  await page.getByText('Ground floor, step-free entrance.').click();
  await page.locator('ss-choice-cards li').first().click({ position: { x: 4, y: 4 } });
  expect(await page.evaluate(() => (window as unknown as { chosen: string[] }).chosen)).toEqual([]);
  await page.getByRole('button', { name: 'Choose Sea view room' }).click();
  expect(await page.evaluate(() => (window as unknown as { chosen: string[] }).chosen)).toEqual(['sea']);
});

test('items re-render: replacing them swaps the cards; heading-level 3 switches to h3', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  await page.evaluate((cards) => {
    const host = document.querySelector('ss-choice-cards');
    if (host === null) throw new Error('missing host');
    host.items = cards.slice(1, 2);
    host.setAttribute('heading-level', '3');
  }, CARDS);
  await expect(page.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Sea view room', level: 3 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(0);
  await page.evaluate(() => document.querySelector('ss-choice-cards')?.setAttribute('heading-level', 'banana'));
  await expect(page.getByRole('heading', { name: 'Sea view room', level: 2 })).toBeVisible(); // unknown: h2
  await page.evaluate(() => {
    const host = document.querySelector('ss-choice-cards');
    if (host !== null) host.items = [];
  });
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('host API: focus() lands on the first button', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  await page.evaluate(() => document.querySelector('ss-choice-cards')?.focus());
  await expect(page.getByRole('button', { name: 'Choose Garden room' })).toBeFocused();
});

test('forced colours: cards keep a border; buttons keep theirs', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'large-simple', specs: SPECS });
  await setup(page);
  const borders = await page
    .locator('ss-choice-cards li, ss-choice-cards button')
    .evaluateAll((els) => els.map((el) => `${getComputedStyle(el).borderTopStyle}|${getComputedStyle(el).borderTopWidth}`));
  expect(new Set(borders)).toEqual(new Set(['solid|1px']));
});

test('reduced motion: nothing transitions or animates', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, testInfo, 'large-simple');
  const motion = await page
    .locator('ss-choice-cards li, ss-choice-cards button')
    .evaluateAll((els) => els.map((el) => `${getComputedStyle(el).transitionDuration}|${getComputedStyle(el).animationName}`));
  expect(new Set(motion)).toEqual(new Set(['0s|none']));
});

test('text is inert: markup in title, lines or button is shown as text, never parsed (R4)', async ({
  page,
}, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      { tag: 'ss-choice-cards' },
    ],
  });
  await page.evaluate((text) => {
    const host = document.querySelector('ss-choice-cards');
    if (host !== null) host.items = [{ value: text, title: text, lines: [text], button: text }];
  }, hostile);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(hostile);
  await expect(page.locator('ss-choice-cards li > p')).toHaveText(hostile);
  await expect(page.locator('ss-choice-cards button')).toHaveText(hostile);
  expect(await page.locator('ss-choice-cards').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
