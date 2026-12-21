/**
 * ss-choice-list component tests. Contract: docs/accessibility.md §5.3 (+ §3.1, §8A).
 * Run: see playwright.config.ts. `items` is a property, so each test mounts, then sets it.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { EXPECTED, MODES, openFixture, readFocusRing } from './harness';
import { fieldsAxeMatrix, fieldsReflowMatrix, useFieldComponents } from './ss-fields-shim';
import type { Setup } from './ss-fields-shim';
import type { ChoiceOption } from '../../src/catalog/ss-choice-list';

useFieldComponents();

const ROOMS: readonly ChoiceOption[] = [
  { value: 'garden', label: 'Garden room, 4,200 rupees a night' },
  { value: 'sea', label: 'Sea view room, 5,800 rupees a night' },
  { value: 'suite', label: 'Harbour suite, 9,500 rupees a night' },
  { value: 'family', label: 'Family room, 7,200 rupees a night' },
];
const ARRIVE: readonly ChoiceOption[] = [
  { value: 'car', label: 'By car' },
  { value: 'train', label: 'By train' },
];
const MEALS: readonly ChoiceOption[] = [
  { value: 'none', label: 'No meals' },
  { value: 'breakfast', label: 'Breakfast' },
];
const LISTS = [ROOMS, ARRIVE, MEALS];
const ERROR = 'Choose a meal plan.';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
  { tag: 'ss-choice-list', attrs: { legend: 'Choose a room', name: 'room', hint: 'Prices are per night.' } },
  { tag: 'ss-choice-list', attrs: { legend: 'How will you arrive?', name: 'arrive', mode: 'immediate' } },
  { tag: 'ss-choice-list', attrs: { legend: 'Meal plan', name: 'meals', error: ERROR } },
];

const setup: Setup = (page) =>
  page.evaluate((lists) => {
    document.querySelectorAll('ss-choice-list').forEach((el, i) => {
      el.items = lists[i] ?? [];
    });
  }, LISTS);

async function open(
  page: Parameters<Setup>[0],
  testInfo: Parameters<typeof openFixture>[1],
  mode: (typeof MODES)[number],
  theme: 'light' | undefined = 'light',
): Promise<void> {
  await openFixture(page, testInfo, theme === undefined ? { mode, specs: SPECS } : { mode, theme, specs: SPECS });
  await setup(page);
}

fieldsAxeMatrix(SPECS, setup);
fieldsReflowMatrix(SPECS, setup);

test('accessibility tree: groups named by legend, counted radios, button list', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your stay" [level=1]
    - group "Choose a room":
      - paragraph: Prices are per night.
      - radio "Garden room, 4,200 rupees a night"
      - radio "Sea view room, 5,800 rupees a night"
      - radio "Harbour suite, 9,500 rupees a night"
      - radio "Family room, 7,200 rupees a night"
    - group "How will you arrive?":
      - list:
        - listitem:
          - button "By car"
        - listitem:
          - button "By train"
    - group "Meal plan":
      - paragraph: ${ERROR}
      - radio "No meals"
      - radio "Breakfast"
  `);
  await expect(page.getByRole('group', { name: 'Choose a room' })).toHaveAccessibleDescription(
    'Prices are per night.',
  );
  await expect(page.getByRole('group', { name: 'Meal plan' })).toHaveAccessibleDescription(ERROR);
});

test('markup: fieldset + legend, native radios sharing a name inside labels; no custom roles on radios', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const info = await page.locator('ss-choice-list').first().evaluate((host) => {
    const radios = [...host.querySelectorAll('input')];
    return {
      fieldsets: host.querySelectorAll('fieldset').length,
      legend: host.querySelector('legend')?.textContent,
      types: [...new Set(radios.map((r) => r.type))],
      names: [...new Set(radios.map((r) => r.name))],
      wrapped: radios.every((r) => r.closest('label') !== null),
      roles: radios.map((r) => r.getAttribute('role')),
      invalid: radios.map((r) => r.getAttribute('aria-invalid')),
    };
  });
  expect(info.fieldsets).toBe(1);
  expect(info.legend).toBe('Choose a room');
  expect(info.types).toEqual(['radio']);
  expect(info.names).toEqual(['room']);
  expect(info.wrapped).toBe(true);
  expect(info.roles).toEqual([null, null, null, null]);
  expect(info.invalid).toEqual([null, null, null, null]); // aria-invalid is not allowed on a radio
});

for (const mode of MODES) {
  test(`keyboard, radio mode: one tab stop, arrows move and select, ring on the row (${mode})`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, mode);
    const garden = page.getByRole('radio', { name: /^Garden room/ });
    const sea = page.getByRole('radio', { name: /^Sea view/ });
    const suite = page.getByRole('radio', { name: /^Harbour suite/ });
    const car = page.getByRole('button', { name: 'By car', exact: true });
    await page.evaluate(() => {
      const w = window as unknown as { changes: string[] };
      w.changes = [];
      document.querySelector('main')?.addEventListener('change', (e) => {
        w.changes.push((e.target as HTMLInputElement).value);
      });
    });

    await page.keyboard.press('Tab');
    await expect(garden).toBeFocused();
    await expect(garden).not.toBeChecked(); // focusing does not choose
    const rowRing = await garden.evaluate((input) => {
      const row = input.closest('label');
      if (row === null) throw new Error('no row');
      const cs = getComputedStyle(row);
      const probe = document.createElement('span');
      probe.style.color = cs.getPropertyValue('--ss-focus-color').trim();
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return { style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, expected: color };
    });
    expect(rowRing.style).toBe('solid');
    expect(rowRing.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(rowRing.color).toBe(rowRing.expected);

    await page.keyboard.press('ArrowDown');
    await expect(sea).toBeFocused();
    await expect(sea).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(suite).toBeChecked();
    await page.keyboard.press('ArrowUp');
    await expect(sea).toBeChecked();

    // Tab leaves the group in one step (native radio behaviour) and Shift+Tab returns to the choice.
    await page.keyboard.press('Tab');
    await expect(car).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(sea).toBeFocused();

    const state = await page.evaluate(() => ({
      value: (document.querySelector('ss-choice-list') as HTMLElement & { value: string }).value,
      changes: (window as unknown as { changes: string[] }).changes,
    }));
    expect(state.value).toBe('sea');
    expect(state.changes).toEqual(['sea', 'suite', 'sea']);

    // A11Y 5.3 / CT 5: each row is at least --ss-target high; gap between rows = --ss-gap.
    const boxes = await page.locator('ss-choice-list').first().locator('label').evaluateAll((rows) =>
      rows.map((row) => {
        const r = row.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      }),
    );
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    const [first, second] = boxes;
    if (first === undefined || second === undefined) throw new Error('missing rows');
    expect(Math.round(second.top - first.bottom)).toBe(EXPECTED[mode].gap);
  });

  test(`keyboard, immediate mode: Tab between buttons, Enter and Space fire ss-choose (${mode})`, async ({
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
    const car = page.getByRole('button', { name: 'By car', exact: true });
    const train = page.getByRole('button', { name: 'By train', exact: true });
    await page.getByRole('radio', { name: /^Garden room/ }).focus();
    await page.keyboard.press('Tab');
    await expect(car).toBeFocused();
    const ring = await readFocusRing(car);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(train).toBeFocused();
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => (window as unknown as { chosen: string[] }).chosen)).toEqual([
      'car',
      'train',
    ]);
    const box = await car.boundingBox();
    if (box === null) throw new Error('missing bounding box');
    expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
  });
}

test('value: attribute pre-selects, property reads and writes, items keep the choice on re-render', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const result = await page.evaluate((rooms) => {
    const host = document.querySelector('ss-choice-list');
    if (host === null) throw new Error('missing host');
    const before = host.value;
    host.value = 'suite';
    const afterSet = host.value;
    host.items = rooms.slice(0, 3); // re-render with the same options
    const afterRender = host.value;
    host.value = 'nope'; // unknown value: nothing checked
    return { before, afterSet, afterRender, afterUnknown: host.value };
  }, ROOMS);
  expect(result).toEqual({ before: '', afterSet: 'suite', afterRender: 'suite', afterUnknown: '' });
  await page.evaluate(() => document.querySelector('ss-choice-list')?.setAttribute('value', 'garden'));
  await expect(page.getByRole('radio', { name: /^Garden room/ })).toBeChecked();
});

test('error path: icon + words + a thicker rule, described by the group; clears cleanly', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const meals = page.getByRole('group', { name: 'Meal plan' });
  const rooms = page.getByRole('group', { name: 'Choose a room' });
  const rule = (g: typeof meals): Promise<string> =>
    g.evaluate((el) => getComputedStyle(el).borderInlineStartWidth);
  expect(await rule(rooms)).toBe('0px');
  expect(await rule(meals)).toBe('3px'); // 3 x --ss-border-width: not colour alone
  const error = meals.locator('.ss-error:not([hidden])');
  await expect(error).toHaveText(ERROR);
  await expect(error.locator('svg')).toHaveAttribute('aria-hidden', 'true');

  await meals.getByRole('radio', { name: 'Breakfast' }).check();
  await page.locator('ss-choice-list').nth(2).evaluate((el) => el.removeAttribute('error'));
  await expect(meals).not.toHaveAttribute('aria-describedby', /.+/);
  expect(await rule(meals)).toBe('0px');
  await expect(meals.getByRole('radio', { name: 'Breakfast' })).toBeChecked();

  // flow.md 14: the error summary link focuses the group through the host.
  await page.evaluate(() => (document.querySelectorAll('ss-choice-list')[2] as HTMLElement).focus());
  await expect(meals.getByRole('radio', { name: 'Breakfast' })).toBeFocused(); // the chosen radio
  await page.evaluate(() => (document.querySelectorAll('ss-choice-list')[0] as HTMLElement).focus());
  await expect(rooms.getByRole('radio', { name: /^Garden room/ })).toBeFocused(); // else the first
});

test('selected is not colour alone: a frame three times as thick, and the radio itself', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  await page.getByRole('radio', { name: /^Sea view/ }).check();
  const frames = await page
    .locator('ss-choice-list')
    .first()
    .locator('label')
    .evaluateAll((rows) =>
      rows.map((row) => {
        const cs = getComputedStyle(row);
        return { border: cs.borderTopWidth, shadow: cs.boxShadow };
      }),
    );
  expect(frames.map((f) => f.border)).toEqual(['1px', '1px', '1px', '1px']);
  expect(frames.map((f) => f.shadow !== 'none')).toEqual([false, true, false, false]);
  expect(frames[1]?.shadow).toMatch(/inset/);
  expect(frames[1]?.shadow).toMatch(/2px/); // 1 px border + 2 px ring
});

test('forced colours: rows keep a border; the checked radio is still a distinct shape', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page, testInfo, 'lean', undefined);
  await page.getByRole('radio', { name: /^Sea view/ }).check();
  const rows = await page
    .locator('ss-choice-list label')
    .evaluateAll((els) => els.map((el) => ({ style: getComputedStyle(el).borderTopStyle, w: getComputedStyle(el).borderTopWidth })));
  for (const row of rows) {
    expect(row.style).not.toBe('none');
    expect(row.w).not.toBe('0px');
  }
  await expect(page.getByRole('radio', { name: /^Sea view/ })).toBeChecked();
});

test('reduced motion: nothing transitions or animates', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, testInfo, 'lean');
  const motion = await page
    .locator('ss-choice-list label, ss-choice-list button')
    .evaluateAll((els) => els.map((el) => `${getComputedStyle(el).transitionDuration}|${getComputedStyle(el).animationName}`));
  expect(new Set(motion)).toEqual(new Set(['0s|none']));
});

test('text is inert: markup in legend, hint, error or labels is shown as text, never parsed (R4)', async ({
  page,
}, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      { tag: 'ss-choice-list', attrs: { legend: hostile, hint: hostile, error: hostile } },
      { tag: 'ss-choice-list', attrs: { legend: 'Immediate', mode: 'immediate' } },
    ],
  });
  await page.evaluate((text) => {
    document.querySelectorAll('ss-choice-list').forEach((el) => {
      el.items = [{ value: text, label: text }];
    });
  }, hostile);
  await expect(page.locator('ss-choice-list legend').first()).toHaveText(hostile);
  await expect(page.locator('ss-choice-list .ss-hint').first()).toHaveText(hostile);
  await expect(page.locator('ss-choice-list .ss-error').first()).toHaveText(hostile);
  await expect(page.locator('ss-choice-list label')).toHaveText(hostile);
  await expect(page.locator('ss-choice-list ss-button button')).toHaveText(hostile);
  expect(await page.locator('ss-choice-list').evaluateAll((els) => els.map((el) => el.querySelectorAll('img, b').length))).toEqual([0, 0]);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
