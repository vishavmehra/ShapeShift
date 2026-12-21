/**
 * ss-date component tests. Contract: docs/accessibility.md §5.4 (+ §8A), markup per CLAUDE.md §8.3
 * (three native selects). Run: see playwright.config.ts. Pure date rules: ss-date.test.ts.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { EXPECTED, MODES, openFixture, readFocusRing } from './harness';
import { fieldsAxeMatrix, fieldsReflowMatrix, useFieldComponents } from './ss-fields-shim';

useFieldComponents();

const HINT = 'Choose the day you arrive.';
const ERROR = 'Choose a departure date.';
const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your dates' } },
  {
    tag: 'ss-date',
    attrs: {
      label: 'Arrival date',
      name: 'arrival',
      value: '2027-03-14',
      min: '2027-01-01',
      max: '2028-12-31',
      hint: HINT,
    },
  },
  {
    tag: 'ss-date',
    attrs: {
      label: 'Departure date',
      name: 'departure',
      min: '2027-01-01',
      max: '2028-12-31',
      required: '',
      error: ERROR,
    },
  },
];

fieldsAxeMatrix(SPECS);
fieldsReflowMatrix(SPECS);

interface DateHost extends HTMLElement {
  value: string;
  problem: string | null;
  parts: { day: string; month: string; year: string };
}

test('accessibility tree: group named by the legend, three named selects with values', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your dates" [level=1]
    - group "Arrival date":
      - paragraph: ${HINT}
      - combobox "Day":
        - option "14" [selected]
      - combobox "Month":
        - option "March" [selected]
      - combobox "Year":
        - option "2027" [selected]
    - group "Departure date":
      - paragraph: ${ERROR}
      - combobox "Day"
      - combobox "Month"
      - combobox "Year"
  `);
  const arrival = page.getByRole('group', { name: 'Arrival date' });
  await expect(arrival).toHaveAccessibleDescription(HINT);
  await expect(page.getByRole('group', { name: 'Departure date' })).toHaveAccessibleDescription(ERROR);
  await expect(page.getByRole('combobox', { name: 'Year' }).first().locator('option')).toHaveText([
    '',
    '2027',
    '2028',
  ]);
});

test('markup: fieldset + legend, three native selects each with a visible label; no date input', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const info = await page.locator('ss-date').evaluateAll((hosts) =>
    hosts.map((host) => ({
      fieldsets: host.querySelectorAll('fieldset').length,
      legend: host.querySelector('legend')?.textContent ?? '',
      selects: [...host.querySelectorAll('select')].map((s) => ({
        label: host.querySelector(`label[for="${s.id}"]`)?.textContent ?? null,
        ariaLabel: s.getAttribute('aria-label'),
        name: s.getAttribute('name'),
      })),
      dateInputs: host.querySelectorAll('input').length,
      hostRole: host.getAttribute('role'),
    })),
  );
  expect(info).toEqual([
    {
      fieldsets: 1,
      legend: 'Arrival date',
      selects: [
        { label: 'Day', ariaLabel: null, name: 'arrival-day' },
        { label: 'Month', ariaLabel: null, name: 'arrival-month' },
        { label: 'Year', ariaLabel: null, name: 'arrival-year' },
      ],
      dateInputs: 0,
      hostRole: null,
    },
    {
      fieldsets: 1,
      legend: 'Departure date',
      selects: [
        { label: 'Day', ariaLabel: null, name: 'departure-day' },
        { label: 'Month', ariaLabel: null, name: 'departure-month' },
        { label: 'Year', ariaLabel: null, name: 'departure-year' },
      ],
      dateInputs: 0,
      hostRole: null,
    },
  ]);
});

for (const mode of MODES) {
  test(`keyboard: Tab order, choosing with the keys, change events, focus ring, size (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const group = page.getByRole('group', { name: 'Departure date' });
    const day = group.getByRole('combobox', { name: 'Day' });
    const month = group.getByRole('combobox', { name: 'Month' });
    const year = group.getByRole('combobox', { name: 'Year' });
    await page.evaluate(() => {
      const w = window as unknown as { changes: string[] };
      w.changes = [];
      document.querySelector('main')?.addEventListener('change', (e) => {
        w.changes.push((e.target as HTMLSelectElement).name);
      });
    });

    // Tab: arrival day, month, year, then departure day.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
    await expect(day).toBeFocused();
    const ring = await readFocusRing(day);
    expect(ring.focusVisible).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);

    // A closed select changes with the arrow keys and with type-ahead.
    await page.keyboard.press('ArrowDown');
    await expect(day).toHaveValue('1');
    await page.keyboard.press('Tab');
    await expect(month).toBeFocused();
    await page.keyboard.type('Jun');
    await expect(month).toHaveValue('6');
    await page.keyboard.press('Tab');
    await expect(year).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(year).toHaveValue('2027');

    const state = await page.evaluate(() => {
      const host = document.querySelectorAll('ss-date')[1] as DateHost;
      return {
        value: host.value,
        problem: host.problem,
        parts: host.parts,
        changes: (window as unknown as { changes: string[] }).changes,
      };
    });
    expect(state.value).toBe('2027-06-01');
    expect(state.problem).toBeNull();
    expect(state.parts).toEqual({ day: '1', month: '6', year: '2027' });
    // Type-ahead fires one change per key that moves the selection ("J" then "Ju"), so compare
    // the order in which the three selects changed, not the count.
    expect(state.changes.filter((n, i, all) => n !== all[i - 1])).toEqual([
      'departure-day',
      'departure-month',
      'departure-year',
    ]);

    // A11Y 5.4 / CT 5: every select is at least --ss-target high.
    for (const loc of [day, month, year]) {
      const box = await loc.boundingBox();
      if (box === null) throw new Error('missing bounding box');
      expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    }
  });
}

test('value and problem codes: empty, incomplete, impossible, before-min, after-max, ok', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const group = page.getByRole('group', { name: 'Departure date' });
  const read = (): Promise<{ value: string; problem: string | null }> =>
    page.evaluate(() => {
      const host = document.querySelectorAll('ss-date')[1] as DateHost;
      return { value: host.value, problem: host.problem };
    });
  expect(await read()).toEqual({ value: '', problem: 'empty' });
  await group.getByRole('combobox', { name: 'Day' }).selectOption('31');
  expect(await read()).toEqual({ value: '', problem: 'incomplete' });
  await group.getByRole('combobox', { name: 'Month' }).selectOption('2');
  await group.getByRole('combobox', { name: 'Year' }).selectOption('2027');
  expect(await read()).toEqual({ value: '', problem: 'impossible' }); // 31 February
  await group.getByRole('combobox', { name: 'Day' }).selectOption('28');
  expect(await read()).toEqual({ value: '2027-02-28', problem: null });
  await page.evaluate(() => document.querySelectorAll('ss-date')[1]?.setAttribute('min', '2027-03-01'));
  expect(await read()).toEqual({ value: '2027-02-28', problem: 'before-min' });
  await page.evaluate(() => {
    const host = document.querySelectorAll('ss-date')[1] as HTMLElement;
    host.removeAttribute('min');
    host.setAttribute('max', '2027-02-27');
  });
  expect(await read()).toEqual({ value: '2027-02-28', problem: 'after-max' });
});

test('leap day: 29 February exists in 2028 only', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const group = page.getByRole('group', { name: 'Departure date' });
  await group.getByRole('combobox', { name: 'Day' }).selectOption('29');
  await group.getByRole('combobox', { name: 'Month' }).selectOption('2');
  await group.getByRole('combobox', { name: 'Year' }).selectOption('2027');
  const read = (): Promise<string> =>
    page.evaluate(() => (document.querySelectorAll('ss-date')[1] as DateHost).value);
  expect(await read()).toBe('');
  await group.getByRole('combobox', { name: 'Year' }).selectOption('2028');
  expect(await read()).toBe('2028-02-29');
});

test('error path: icon + words + thicker borders, aria-invalid on each select, group described', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const arrival = page.getByRole('group', { name: 'Arrival date' });
  const departure = page.getByRole('group', { name: 'Departure date' });
  const widths = (g: typeof arrival): Promise<string[]> =>
    g.locator('select').evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth));
  expect(await widths(arrival)).toEqual(['1px', '1px', '1px']);
  expect(await widths(departure)).toEqual(['3px', '3px', '3px']);
  await expect(departure.locator('select[aria-invalid="true"]')).toHaveCount(3);
  await expect(departure.locator('select[aria-required="true"]')).toHaveCount(3);
  await expect(arrival.locator('select[aria-invalid]')).toHaveCount(0);
  const error = departure.locator('.ss-error:not([hidden])');
  await expect(error).toHaveText(ERROR);
  await expect(error.locator('svg')).toHaveAttribute('aria-hidden', 'true');

  // The flow sets and clears the error; the selection is kept.
  await departure.getByRole('combobox', { name: 'Day' }).selectOption('9');
  const host = page.locator('ss-date').nth(1);
  await host.evaluate((el) => el.removeAttribute('error'));
  await expect(departure.locator('select[aria-invalid]')).toHaveCount(0);
  await expect(departure).not.toHaveAttribute('aria-describedby', /.+/);
  await expect(departure.getByRole('combobox', { name: 'Day' })).toHaveValue('9');
  expect(await widths(departure)).toEqual(['1px', '1px', '1px']);

  // flow.md 14: the error summary link focuses the first select through the host.
  await page.evaluate(() => (document.querySelectorAll('ss-date')[1] as HTMLElement).focus());
  await expect(departure.getByRole('combobox', { name: 'Day' })).toBeFocused();
});

test('value in the attribute can be changed later and widens the year list when needed', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const host = document.querySelector('ss-date') as DateHost;
    host.value = '2030-12-25';
    return { value: host.value, parts: host.parts };
  });
  expect(result).toEqual({ value: '2030-12-25', parts: { day: '25', month: '12', year: '2030' } });
  const years = await page.getByRole('combobox', { name: 'Year' }).first().locator('option').allTextContents();
  expect(years).toEqual(['', '2027', '2028', '2029', '2030']);
});

test('month names follow the page language and digits stay Latin', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      {
        tag: 'div',
        attrs: { lang: 'hi' },
        children: [{ tag: 'ss-date', attrs: { label: 'Date', value: '2027-03-14', min: '2027-01-01', max: '2027-12-31' } }],
      },
    ],
  });
  const months = await page.locator('ss-date select').nth(1).locator('option').allTextContents();
  expect(months).toHaveLength(13);
  expect(months[1]).toBe('जनवरी');
  expect(months[3]).toBe('मार्च');
  expect(await page.locator('ss-date select').first().inputValue()).toBe('14');
  expect(await page.locator('ss-date select').nth(2).locator('option:checked').textContent()).toBe('2027');
});

test('forced colours: borders stay and an error stays thicker than normal', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const widths = await page
    .locator('ss-date select')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth));
  expect(widths).toEqual(['1px', '1px', '1px', '3px', '3px', '3px']);
});

test('text is inert: markup in label, hint or error is shown as text, never parsed (R4)', async ({
  page,
}, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      { tag: 'ss-date', attrs: { label: hostile, hint: hostile, error: hostile, min: '2027-01-01', max: '2027-12-31' } },
    ],
  });
  await expect(page.locator('ss-date legend')).toHaveText(hostile);
  await expect(page.locator('ss-date .ss-hint')).toHaveText(hostile);
  await expect(page.locator('ss-date .ss-error')).toHaveText(hostile);
  expect(await page.locator('ss-date').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
