/**
 * ss-choice-list component tests. Contract: docs/accessibility.md §5.3 (+ §3.1, §8A).
 * Run: see playwright.config.ts. `items` is a property, so each test mounts, then sets it.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix, THEMES } from './harness';
import type { AfterMount, Theme } from './harness';
import type { ChoiceOption } from '../../src/catalog/ss-choice-list';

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
  { tag: 'ss-choice-list', attrs: { legend: 'Meal plan', name: 'meals', required: '', error: ERROR } },
];

const setup: AfterMount = (page) =>
  page.evaluate((lists) => {
    document.querySelectorAll('ss-choice-list').forEach((el, i) => {
      el.items = lists[i] ?? [];
    });
  }, LISTS);

async function open(
  page: Parameters<AfterMount>[0],
  testInfo: Parameters<typeof openFixture>[1],
  mode: (typeof MODES)[number],
  theme: Theme | undefined = 'light',
): Promise<void> {
  await openFixture(page, testInfo, theme === undefined ? { mode, specs: SPECS } : { mode, theme, specs: SPECS });
  await setup(page);
}

axeMatrix(SPECS, setup);
reflowMatrix(SPECS, setup);

test('accessibility tree: groups named by legend, counted radios, button list', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your stay" [level=1]
    - radiogroup "Choose a room (optional)":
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
    - radiogroup "Meal plan":
      - paragraph: "Error: ${ERROR}"
      - radio "No meals"
      - radio "Breakfast"
  `);
  await expect(page.getByRole('radiogroup', { name: 'Choose a room' })).toHaveAccessibleDescription(
    'Prices are per night.',
  );
  await expect(page.getByRole('radiogroup', { name: 'Meal plan' })).toHaveAccessibleDescription(`Error: ${ERROR}`);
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
  expect(info.legend).toBe('Choose a room (optional)');
  expect(info.types).toEqual(['radio']);
  expect(info.names).toEqual(['room']);
  expect(info.wrapped).toBe(true);
  expect(info.roles).toEqual([null, null, null, null]);
  expect(info.invalid).toEqual([null, null, null, null]); // the state lives on the radiogroup (D-52)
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
  const meals = page.getByRole('radiogroup', { name: 'Meal plan' });
  const rooms = page.getByRole('radiogroup', { name: 'Choose a room' });
  const rule = (g: typeof meals): Promise<string> =>
    g.evaluate((el) => getComputedStyle(el).borderInlineStartWidth);
  expect(await rule(rooms)).toBe('0px');
  expect(await rule(meals)).toBe('3px'); // 3 x --ss-border-width: not colour alone
  const error = meals.locator('.ss-error:not([hidden])');
  await expect(error).toHaveText(`Error: ${ERROR}`);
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
  // and the circle itself: only the chosen one is a ring around a filled dot (a shape, not a hue)
  const dots = await page
    .locator('ss-choice-list')
    .first()
    .locator('.ss-radio-mark')
    .evaluateAll((marks) => marks.map((m) => getComputedStyle(m).boxShadow !== 'none'));
  expect(dots).toEqual([false, true, false, false]);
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
  // the drawn circle opts out of colour forcing, so the ring-and-dot shape survives
  const marks = await page
    .locator('ss-choice-list .ss-options')
    .first()
    .locator('.ss-radio-mark')
    .evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        return {
          known: CSS.supports('forced-color-adjust', 'none'),
          adjust: cs.getPropertyValue('forced-color-adjust'),
          dot: cs.boxShadow !== 'none',
          border: cs.borderTopStyle,
        };
      }),
    );
  // VERIFY IN WEBKIT: it has no forced-colors mode and does not know forced-color-adjust, so the
  // property can only be asserted where the engine knows it (Chromium, Firefox).
  if (marks[0]?.known === true) expect(marks.map((m) => m.adjust)).toEqual(['none', 'none', 'none', 'none']);
  expect(marks.map((m) => m.dot)).toEqual([false, true, false, false]);
  for (const m of marks) expect(m.border).toBe('solid');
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
  await expect(page.locator('ss-choice-list legend').first()).toHaveText(`${hostile} (optional)`);
  await expect(page.locator('ss-choice-list .ss-hint').first()).toHaveText(hostile);
  await expect(page.locator('ss-choice-list .ss-error').first()).toHaveText(`Error: ${hostile}`);
  await expect(page.locator('ss-choice-list label')).toHaveText(hostile);
  await expect(page.locator('ss-choice-list ss-button button')).toHaveText(hostile);
  expect(await page.locator('ss-choice-list').evaluateAll((els) => els.map((el) => el.querySelectorAll('img, b').length))).toEqual([0, 0]);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

test('radio mode is a radiogroup carrying aria-required and aria-invalid; immediate mode stays a plain group (D-52)', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const read = (): Promise<{ role: string | null; required: string | null; invalid: string | null }[]> =>
    page.locator('ss-choice-list fieldset').evaluateAll((els) =>
      els.map((el) => ({
        role: el.getAttribute('role'),
        required: el.getAttribute('aria-required'),
        invalid: el.getAttribute('aria-invalid'),
      })),
    );
  expect(await read()).toEqual([
    { role: 'radiogroup', required: null, invalid: null },
    { role: null, required: null, invalid: null },
    { role: 'radiogroup', required: 'true', invalid: 'true' },
  ]);
  // Each state follows its attribute, in both directions.
  await page.evaluate(() => {
    const [rooms, , meals] = document.querySelectorAll('ss-choice-list');
    rooms?.setAttribute('required', '');
    meals?.removeAttribute('error');
  });
  expect(await read()).toEqual([
    { role: 'radiogroup', required: 'true', invalid: null },
    { role: null, required: null, invalid: null },
    { role: 'radiogroup', required: 'true', invalid: null },
  ]);
  // A group of buttons that act at once is not a radiogroup and has nothing to require.
  await page.evaluate(() => {
    const [rooms] = document.querySelectorAll('ss-choice-list');
    rooms?.setAttribute('mode', 'immediate');
  });
  expect((await read())[0]).toEqual({ role: null, required: null, invalid: null });
  await expect(page.locator('ss-choice-list legend').first()).toHaveText('Choose a room');
});

test('required: the legend says "(optional)" for the rest, in words, never by colour (D-51, SC 3.3.2)', async ({
  page,
}, testInfo) => {
  await open(page, testInfo, 'lean');
  const legends = await page.locator('ss-choice-list legend').allTextContents();
  expect(legends).toEqual(['Choose a room (optional)', 'How will you arrive?', 'Meal plan']);
  await expect(page.getByRole('radiogroup', { name: 'Meal plan', exact: true })).toBeVisible();
});

test('value is a property: kept when the options arrive later, never written to an attribute (D-56)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
      { tag: 'ss-choice-list', attrs: { legend: 'Choose a room', name: 'room', required: '' } },
    ],
  });
  const result = await page.evaluate((rooms) => {
    const host = document.querySelector('ss-choice-list');
    if (host === null) throw new Error('missing host');
    host.value = 'sea'; // before any option exists
    const early = host.value;
    host.items = rooms;
    return { early, value: host.value, attr: host.hasAttribute('value') };
  }, ROOMS);
  expect(result).toEqual({ early: 'sea', value: 'sea', attr: false });
  await expect(page.getByRole('radio', { name: /^Sea view/ })).toBeChecked();

  // The person chooses another; a later re-render of the options keeps what they chose.
  await page.getByRole('radio', { name: /^Garden room/ }).check();
  const after = await page.evaluate((rooms) => {
    const host = document.querySelector('ss-choice-list');
    if (host === null) throw new Error('missing host');
    host.items = rooms.slice(0, 3);
    return { value: host.value, attr: host.hasAttribute('value') };
  }, ROOMS);
  expect(after).toEqual({ value: 'garden', attr: false });
  await expect(page.getByRole('radio', { name: /^Garden room/ })).toBeChecked();
});

test('language switch: the optional word and the error word follow the copy table (D-54)', async ({
  page,
}, testInfo) => {
  await installCopySwitch(page, testInfo);
  await open(page, testInfo, 'lean');
  await setCopy(page, HI_COPY);
  await expect(page.locator('ss-choice-list legend').first()).toHaveText('Choose a room (वैकल्पिक)');
  await expect(page.locator('ss-choice-list .ss-error:not([hidden])')).toHaveText(`त्रुटि: ${ERROR}`);
});

for (const mode of MODES) {
  test(`radio circle scales with the mode: 1.5 x the text size (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, mode);
    const box = await page.locator('ss-choice-list label', { hasText: 'Garden room' }).locator('.ss-radio-mark').boundingBox();
    if (box === null) throw new Error('missing bounding box');
    expect(box.width).toBeCloseTo(EXPECTED[mode].textPx * 1.5, 1);
    expect(box.height).toBeCloseTo(EXPECTED[mode].textPx * 1.5, 1);
  });
}

// Target size (SC 2.5.8 and the audit's own target-size rule): the audit measures each control's
// OWN box, so a big label around a small native radio still fails. The radio input itself covers
// the whole row (the visible circle is a separate decorative mark), in every mode.
for (const mode of MODES) {
  test(`every radio input's own box meets the mode target in both dimensions (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, mode);
    const boxes = await page
      .locator('ss-choice-list input[type="radio"]')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height })));
    expect(boxes.length).toBe(6);
    for (const box of boxes) {
      expect(box.w).toBeGreaterThanOrEqual(EXPECTED[mode].target);
      expect(box.h).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    }
  });

  test(`the whole row is the pointer target: a click on its far edge selects it (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, mode);
    const row = page.locator('ss-choice-list label').nth(2);
    const box = await row.boundingBox();
    if (box === null) throw new Error('missing bounding box');
    const farX = box.x + box.width - 3;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.tagName, [
      farX,
      box.y + box.height - 3,
    ] as const);
    expect(hit).toBe('INPUT');
    await page.mouse.click(farX, box.y + box.height / 2);
    await expect(page.getByRole('radio', { name: /^Harbour suite/ })).toBeChecked();
  });
}

// Non-text contrast (SC 1.4.11): the ring of an UNCHECKED radio is what shows where to choose.
// This samples real pixels of the drawn circle instead of trusting a token.
const contrastOfRing = async (
  page: Parameters<AfterMount>[0],
  radio: ReturnType<Parameters<AfterMount>[0]['locator']>,
): Promise<number> => {
  const png = await radio.screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const at = (x: number, y: number): number[] => [0, 1, 2].map((c) => data[(y * width + x) * 4 + c] ?? 0);
    const luminance = (rgb: number[]): number => {
      const [r = 0, g = 0, b = 0] = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]): number => {
      const [hi, lo] = [Math.max(luminance(a), luminance(b)), Math.min(luminance(a), luminance(b))];
      return (hi + 0.05) / (lo + 0.05);
    };
    const background = at(0, 0); // the corner lies outside the circle: the row's own background
    let best = 1;
    for (let x = 0; x < width / 2; x += 1) best = Math.max(best, ratio(at(x, Math.floor(height / 2)), background));
    for (let y = 0; y < height / 2; y += 1) best = Math.max(best, ratio(at(Math.floor(width / 2), y), background));
    return best;
  }, png.toString('base64'));
};

for (const theme of THEMES) {
  test(`unchecked radio ring is at least 3:1 against the row (${theme})`, async ({ page }, testInfo) => {
    await open(page, testInfo, 'large-simple', theme);
    const ratio = await contrastOfRing(page, page.locator('ss-choice-list label', { hasText: 'Sea view' }).locator('.ss-radio-mark'));
    expect(ratio).toBeGreaterThanOrEqual(3);
  });
}
