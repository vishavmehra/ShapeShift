/**
 * ss-date component tests. Contract: docs/accessibility.md §5.4 (+ §8A), markup per CLAUDE.md §8.3
 * (three native selects). Run: see playwright.config.ts. Pure date rules: ss-date.test.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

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

axeMatrix(SPECS);
reflowMatrix(SPECS);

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
    - group "Arrival date (optional)":
      - paragraph: ${HINT}
      - combobox "Day":
        - option "14" [selected]
      - combobox "Month":
        - option "March" [selected]
      - combobox "Year":
        - option "2027" [selected]
    - group "Departure date":
      - paragraph: "Error: ${ERROR}"
      - combobox "Day"
      - combobox "Month"
      - combobox "Year"
  `);
  const arrival = page.getByRole('group', { name: 'Arrival date' });
  await expect(arrival).toHaveAccessibleDescription(HINT);
  await expect(page.getByRole('group', { name: 'Departure date' })).toHaveAccessibleDescription(`Error: ${ERROR}`);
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
      legend: 'Arrival date (optional)',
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
  // D-51: native required on each select, no aria-required; the optional group says so in words.
  await expect(departure.locator('select[required]')).toHaveCount(3);
  await expect(departure.locator('select[aria-required]')).toHaveCount(0);
  await expect(arrival.locator('select[required]')).toHaveCount(0);
  await expect(arrival.locator('legend')).toHaveText('Arrival date (optional)');
  await expect(departure.locator('legend')).toHaveText('Departure date');
  await expect(arrival.locator('select[aria-invalid]')).toHaveCount(0);
  const error = departure.locator('.ss-error:not([hidden])');
  await expect(error).toHaveText(`Error: ${ERROR}`);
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

test('value is a property: it widens the year list, is never written to an attribute, works before connecting (D-56)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const host = document.querySelector('ss-date') as DateHost;
    host.value = '2030-12-25';
    const early = document.createElement('ss-date') as DateHost;
    early.setAttribute('label', 'Early');
    early.setAttribute('min', '2027-01-01');
    early.setAttribute('max', '2027-12-31');
    early.value = '2031-02-03';
    const before = early.value;
    document.querySelector('main')?.append(early);
    return {
      value: host.value,
      parts: host.parts,
      hostAttr: host.getAttribute('value'),
      before,
      after: early.value,
      earlyParts: early.parts,
      earlyAttr: early.hasAttribute('value'),
      earlyHtml: early.outerHTML.includes('2031-02-03'),
    };
  });
  expect(result).toEqual({
    value: '2030-12-25',
    parts: { day: '25', month: '12', year: '2030' },
    hostAttr: '2027-03-14', // the caller's default is left alone
    before: '2031-02-03',
    after: '2031-02-03',
    earlyParts: { day: '3', month: '2', year: '2031' },
    earlyAttr: false,
    earlyHtml: false,
  });
  const years = await page.getByRole('combobox', { name: 'Year' }).first().locator('option').allTextContents();
  expect(years).toEqual(['', '2027', '2028', '2029', '2030']);
  // Clearing through the property empties the selects.
  await page.evaluate(() => {
    (document.querySelector('ss-date') as DateHost).value = '';
  });
  await expect(page.getByRole('combobox', { name: 'Day' }).first()).toHaveValue('');
});

test('the value attribute is a default the caller may change later', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-date').first().evaluate((el) => el.setAttribute('value', '2028-11-02'));
  const group = page.getByRole('group', { name: 'Arrival date' });
  await expect(group.getByRole('combobox', { name: 'Day' })).toHaveValue('2');
  await expect(group.getByRole('combobox', { name: 'Month' })).toHaveValue('11');
  await expect(group.getByRole('combobox', { name: 'Year' })).toHaveValue('2028');
});

test('one locale: months and Day / Month / Year words come from the copy table and switch together (D-54)', async ({
  page,
}, testInfo) => {
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      {
        tag: 'div',
        attrs: { lang: 'hi' }, // not a second source: the page language does not pick the months
        children: [{ tag: 'ss-date', attrs: { label: 'Date', value: '2027-03-14', min: '2027-01-01', max: '2027-12-31' } }],
      },
    ],
  });
  const read = (): Promise<{ words: string[]; legend: string; months: string[]; picked: string[] }> =>
    page.locator('ss-date').evaluate((host) => {
      const selects = [...host.querySelectorAll('select')];
      return {
        words: [...host.querySelectorAll('label')].map((l) => l.textContent ?? ''),
        legend: host.querySelector('legend')?.textContent ?? '',
        months: [...(selects[1]?.options ?? [])].map((o) => o.textContent ?? ''),
        picked: selects.map((s) => s.selectedOptions[0]?.textContent ?? ''),
      };
    });

  const english = await read();
  expect(english.words).toEqual(['Day', 'Month', 'Year']);
  expect(english.legend).toBe('Date (optional)');
  expect(english.months).toHaveLength(13);
  expect([english.months[1], english.months[3]]).toEqual(['January', 'March']);
  expect(english.picked).toEqual(['14', 'March', '2027']);

  await setCopy(page, HI_COPY);
  const hindi = await read();
  expect(hindi.words).toEqual(['दिन', 'महीना', 'वर्ष']);
  expect(hindi.legend).toBe('Date (वैकल्पिक)');
  expect([hindi.months[1], hindi.months[3]]).toEqual(['जनवरी', 'मार्च']);
  expect(hindi.picked).toEqual(['14', 'मार्च', '2027']); // the choice is kept, the digits stay Latin
  await expect(page.getByRole('combobox', { name: 'महीना' })).toHaveValue('3');

  await setCopy(page, { meta: { locale: 'en-IN', version: 1 } }); // words missing: loud keys, not silence
  expect((await read()).months[3]).toBe('March');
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
  await expect(page.locator('ss-date legend')).toHaveText(`${hostile} (optional)`);
  await expect(page.locator('ss-date .ss-hint')).toHaveText(hostile);
  await expect(page.locator('ss-date .ss-error')).toHaveText(`Error: ${hostile}`);
  expect(await page.locator('ss-date').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

// D-143: with no min and no max the year list is today through today + DATE_DEFAULT_WINDOW_DAYS,
// so a booking for next January can be chosen. The clock is pinned: the list depends on the date.
const OPEN: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your dates' } },
  { tag: 'ss-date', attrs: { label: 'Check-in', name: 'checkin' } },
];

const yearsOf = (page: Page): Promise<string[]> =>
  page.getByRole('combobox', { name: 'Year' }).first().locator('option').allTextContents();

for (const [today, expected] of [
  [new Date(2026, 11, 21, 12), ['', '2026', '2027']],
  [new Date(2027, 5, 15, 12), ['', '2027', '2028']],
  [new Date(2027, 0, 1, 0, 30), ['', '2027', '2028']],
] as const) {
  test(`no min or max: the year list runs from today to today + the default window (${today.toDateString()})`, async ({
    page,
  }, testInfo) => {
    await page.clock.install({ time: today });
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: OPEN });
    expect(await yearsOf(page)).toEqual(expected);
  });
}

test('no min or max: a check-in in the next calendar year can be chosen', async ({ page }, testInfo) => {
  await page.clock.install({ time: new Date(2026, 11, 21, 12) });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: OPEN });
  const group = page.getByRole('group', { name: 'Check-in (optional)' });
  await group.getByRole('combobox', { name: 'Day' }).selectOption('10');
  await group.getByRole('combobox', { name: 'Month' }).selectOption('1');
  await group.getByRole('combobox', { name: 'Year' }).selectOption('2027');
  expect(await page.locator('ss-date').evaluate((el) => (el as DateHost).value)).toBe('2027-01-10');
});

test('a bound switches the window off: min or max alone, or both, behave as before', async ({ page }, testInfo) => {
  await page.clock.install({ time: new Date(2026, 11, 21, 12) });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: OPEN });
  const host = page.locator('ss-date');
  await host.evaluate((el) => el.setAttribute('min', '2027-03-01'));
  expect(await yearsOf(page)).toEqual(['', '2027']);
  await host.evaluate((el) => {
    el.removeAttribute('min');
    el.setAttribute('max', '2028-01-31');
  });
  expect(await yearsOf(page)).toEqual(['', '2028']);
  await host.evaluate((el) => {
    el.setAttribute('min', '2027-01-01');
    el.setAttribute('max', '2029-12-31');
  });
  expect(await yearsOf(page)).toEqual(['', '2027', '2028', '2029']);
  // Taking both bounds away brings the window back, and a chosen year is never dropped.
  await host.evaluate((el) => {
    (el as DateHost).value = '2029-05-05';
    el.removeAttribute('min');
    el.removeAttribute('max');
  });
  expect(await yearsOf(page)).toEqual(['', '2026', '2027', '2028', '2029']);
  expect(await host.evaluate((el) => (el as DateHost).value)).toBe('2029-05-05');
});

test('a bound that is not a real date counts as no bound: the window applies', async ({ page }, testInfo) => {
  await page.clock.install({ time: new Date(2026, 11, 21, 12) });
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [{ tag: 'ss-date', attrs: { label: 'Check-in', min: 'soon', max: '2027-02-30' } }],
  });
  expect(await yearsOf(page)).toEqual(['', '2026', '2027']);
});
