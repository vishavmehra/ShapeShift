/**
 * ss-choice-list with per-row details (catalog 0.4.0, design-doc §28 "room_details: Expandable in list").
 * A radio row that has `details` is followed by a native <details> (summary + list). The radio stays one control
 * named by its label alone; the summary is its own full-size, ringed target with a name that says which row it is for.
 * Run: see playwright.config.ts. `items` is a property, so each test mounts, then sets it.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';
import type { AfterMount } from './harness';
import type { ChoiceOption } from '../../src/catalog/ss-choice-list';

const ROOMS: readonly ChoiceOption[] = [
  {
    value: 'garden',
    label: 'Garden room, 4,200 rupees a night',
    details: { text: 'More about Garden room', lines: ['Breakfast is included', 'Floor 1', 'Step-free entrance', 'Roll-in shower'] },
  },
  {
    value: 'sea',
    label: 'Sea view room, 5,800 rupees a night',
    details: { text: 'More about Sea view room', lines: ['Breakfast costs extra', 'Floor 3'] },
  },
  { value: 'suite', label: 'Harbour suite, 9,500 rupees a night' }, // its details never arrived: a plain row
];

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your room' } },
  { tag: 'ss-choice-list', attrs: { legend: 'Choose a room', name: 'room' } },
  { tag: 'ss-choice-list', attrs: { legend: 'Pick one now', name: 'quick', mode: 'immediate' } },
  { tag: 'ss-button', attrs: { label: 'After the list' } },
];

const setup: AfterMount = (page) =>
  page.evaluate((rooms) => {
    document.querySelectorAll('ss-choice-list').forEach((el) => {
      el.items = rooms;
    });
  }, ROOMS);

async function open(page: Parameters<AfterMount>[0], testInfo: Parameters<typeof openFixture>[1], mode: (typeof MODES)[number]): Promise<void> {
  await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
  await setup(page);
}

axeMatrix(SPECS, setup);
reflowMatrix(SPECS, setup);

test('markup: native details and summary beside the label, never inside it; a row with no details is the label alone', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  const info = await page.locator('ss-choice-list').first().evaluate((host) => ({
    disclosures: host.querySelectorAll('details').length,
    summaries: [...host.querySelectorAll('summary')].map((s) => s.textContent),
    insideLabel: host.querySelectorAll('label details, label summary, label ul').length,
    lines: [...host.querySelectorAll('details')].map((d) => [...d.querySelectorAll('li')].map((li) => li.textContent)),
    plainRow: host.querySelector('input[value="suite"]')?.closest('label')?.parentElement?.classList.contains('ss-row'),
    open: [...host.querySelectorAll('details')].map((d) => d.open),
    radios: host.querySelectorAll('input[type="radio"]').length,
  }));
  expect(info.disclosures).toBe(2);
  expect(info.summaries).toEqual(['More about Garden room', 'More about Sea view room']); // each names its room (WCAG 2.4.6)
  expect(info.insideLabel).toBe(0);
  expect(info.lines[0]).toEqual(['Breakfast is included', 'Floor 1', 'Step-free entrance', 'Roll-in shower']);
  expect(info.plainRow).toBe(false); // no wrapper when there is nothing to disclose
  expect(info.open).toEqual([false, false]);
  expect(info.radios).toBe(3);
});

test('the radios keep their names: the disclosure does not leak into the label', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  await expect(page.getByRole('radio', { name: 'Garden room, 4,200 rupees a night', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Harbour suite, 9,500 rupees a night', exact: true })).toBeVisible();
  await expect(page.locator('ss-choice-list').first().getByText('Breakfast is included')).toBeHidden(); // closed: not in the way
});

for (const mode of MODES) {
  test(`keyboard: arrows still move the radios; Tab reaches the summary; Enter and Space open and close it (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, mode);
    const garden = page.getByRole('radio', { name: /^Garden room/ });
    const sea = page.getByRole('radio', { name: /^Sea view/ });
    const summary = page.locator('ss-choice-list').first().getByText('More about Sea view room', { exact: true });
    await page.evaluate(() => {
      const w = window as unknown as { changes: string[] };
      w.changes = [];
      document.querySelector('main')?.addEventListener('change', (e) => w.changes.push((e.target as HTMLInputElement).value));
    });

    await page.keyboard.press('Tab');
    await expect(garden).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(sea).toBeChecked();

    await page.keyboard.press('Tab'); // the next stop after the chosen row is its own disclosure
    await expect(summary).toBeFocused();
    const ring = await readFocusRing(summary);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);
    const box = await summary.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(EXPECTED[mode].target);

    await page.keyboard.press('Enter');
    await expect(page.locator('ss-choice-list').first().getByText('Breakfast costs extra')).toBeVisible();
    await expect(page.locator('ss-choice-list').first().getByText('Floor 3')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.locator('ss-choice-list').first().getByText('Breakfast costs extra')).toBeHidden();

    // Opening and closing never chose anything and never moved the choice.
    await expect(sea).toBeChecked();
    expect(await page.evaluate(() => (window as unknown as { changes: string[] }).changes)).toEqual(['sea']);
    expect(await page.locator('ss-choice-list').first().evaluate((el) => (el as HTMLElement & { value: string }).value)).toBe('sea');
  });
}

test('a pointer press on the summary opens it and leaves the choice alone', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  await page.getByRole('radio', { name: /^Garden room/ }).check();
  await page.locator('ss-choice-list').first().getByText('More about Sea view room', { exact: true }).click();
  await expect(page.locator('ss-choice-list').first().getByText('Floor 3')).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Garden room/ })).toBeChecked();
});

test('immediate mode shows the same disclosure under each button (what the plan counts as shown is shown, I6)', async ({ page }, testInfo) => {
  await open(page, testInfo, 'lean');
  const quick = page.locator('ss-choice-list').nth(1);
  const info = await quick.evaluate((host) => ({
    summaries: [...host.querySelectorAll('li > details > summary')].map((s) => s.textContent),
    lines: [...host.querySelectorAll('details')].map((d) => [...d.querySelectorAll('li')].map((li) => li.textContent)),
    plain: [...host.querySelectorAll(':scope li')].filter((li) => li.querySelector('details') === null && li.parentElement?.tagName === 'UL' && li.closest('details') === null).length,
  }));
  expect(info.summaries).toEqual(['More about Garden room', 'More about Sea view room']);
  expect(info.lines[1]).toEqual(['Breakfast costs extra', 'Floor 3']);
  expect(info.plain).toBe(1); // the suite has no details: a plain button
  await page.evaluate(() => {
    const w = window as unknown as { chosen: string[] };
    w.chosen = [];
    document.querySelector('main')?.addEventListener('ss-choose', (e) => w.chosen.push((e as CustomEvent<{ value: string }>).detail.value));
  });
  await quick.getByText('More about Sea view room', { exact: true }).click();
  await expect(quick.getByText('Floor 3')).toBeVisible();
  const chosen = await page.evaluate(() => (window as unknown as { chosen: string[] }).chosen);
  expect(chosen).toEqual([]); // opening a disclosure never chooses
});
