/**
 * ss-more-details tests. Contract: docs/accessibility.md §5.9, invariant I6 (what a mode hides
 * is counted, never silent), content.md §3 ("2 more details").
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';
import type { AfterMount } from './harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'About the Garden room' } },
  { tag: 'p', text: '₹4,200 a night. Breakfast included.' },
  {
    tag: 'ss-more-details',
    attrs: { text: '2 more details', count: '2' },
    children: [
      { tag: 'p', text: 'Cleaning fee ₹600.' },
      { tag: 'p', text: 'Non-refundable.' },
    ],
  },
];

const expand: AfterMount = async (page) => {
  await page.locator('ss-more-details summary').click();
  await expect(page.getByText('Non-refundable.')).toBeVisible();
};

axeMatrix(SPECS, undefined, 'closed');
axeMatrix(SPECS, expand, 'open');
reflowMatrix(SPECS, expand, 'open');

test('accessibility tree: a disclosure named by its text, collapsed then expanded', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // VERIFY IN PLAYWRIGHT: Chromium exposes <details> as a group named by its <summary>.
  await expect(page.locator('ss-more-details')).toMatchAriaSnapshot('- group: 2 more details');
  await page.locator('ss-more-details summary').click();
  await expect(page.locator('ss-more-details')).toMatchAriaSnapshot(`
    - group:
      - text: 2 more details
      - paragraph: Cleaning fee ₹600.
      - paragraph: Non-refundable.
  `);
});

test('I6: the count is in the summary text and matches the hidden items', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const facts = await page.locator('ss-more-details').evaluate((host) => ({
    summary: host.querySelector('summary')?.textContent ?? null,
    count: host.getAttribute('data-ss-count'),
    hidden: host.querySelectorAll('.ss-more-body > *').length,
  }));
  expect(facts.summary).toContain(facts.count ?? 'no count');
  expect(Number(facts.count)).toBe(facts.hidden);
});

test('hidden content is in the page but not visible until opened; nothing is lost', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-more-details p')).toHaveCount(2);
  await expect(page.getByText('Cleaning fee ₹600.')).toBeHidden();
  await page.locator('ss-more-details summary').click();
  await expect(page.getByText('Cleaning fee ₹600.')).toBeVisible();
  await expect(page.getByText('Non-refundable.')).toBeVisible();
});

test('keyboard: Tab reaches the summary; Enter and Space toggle it', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.keyboard.press('Tab');
  await expect(page.locator('ss-more-details summary')).toBeFocused();
  const open = (): Promise<boolean> => page.locator('ss-more-details details').evaluate((d) => (d as HTMLDetailsElement).open);
  await page.keyboard.press('Enter');
  expect(await open()).toBe(true);
  await page.keyboard.press('Space');
  expect(await open()).toBe(false);
  await page.keyboard.press('Space');
  expect(await open()).toBe(true);
});

for (const mode of MODES) {
  test(`summary is a full-size target with the focus ring (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const summary = page.locator('ss-more-details summary');
    const box = await summary.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    await page.keyboard.press('Tab');
    const ring = await readFocusRing(summary);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${String(EXPECTED[mode].ring)}px`);
    expect(ring.color).toBe(ring.expectedColor);
  });
}

test('the chevron adds no text to the name; the name is exactly the summary text', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-more-details')).toMatchAriaSnapshot('- group: 2 more details');
  const content = await page
    .locator('ss-more-details summary')
    .evaluate((el) => getComputedStyle(el, '::before').content);
  expect(content).toBe('""');
});

test('content added after the element is connected is moved inside the details', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-more-details').evaluate((host) => {
    const late = document.createElement('p');
    late.textContent = 'Late fact.';
    host.append(late);
  });
  await expect(page.locator('ss-more-details .ss-more-body > p')).toHaveCount(3);
  await expect(page.getByText('Late fact.')).toBeHidden();
  expect(await page.locator('ss-more-details').evaluate((host) => host.children.length)).toBe(1);
});

test('changing the text keeps the open state and the content', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-more-details summary').click();
  await page.locator('ss-more-details').evaluate((host) => {
    host.setAttribute('text', '3 more details');
    host.setAttribute('count', '3');
  });
  await expect(page.locator('ss-more-details summary')).toHaveText('3 more details');
  expect(await page.locator('ss-more-details details').evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
  await expect(page.getByText('Non-refundable.')).toBeVisible();
  expect(await page.locator('ss-more-details').getAttribute('data-ss-count')).toBe('3');
});

test('markup in the summary text is shown as characters (R4)', async ({ page }, testInfo) => {
  const evil = '<img src=x onerror="window.name=\'pwned\'">';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [{ tag: 'ss-more-details', attrs: { text: evil, count: '1' }, children: [{ tag: 'p', text: 'x' }] }],
  });
  await expect(page.locator('ss-more-details summary')).toHaveText(evil);
  expect(await page.locator('ss-more-details img').count()).toBe(0);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.name)).toBe('');
});

test('forced colours: the box keeps a border and the chevron follows the text colour', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const style = await page.locator('ss-more-details summary').evaluate((el) => {
    const cs = getComputedStyle(el, '::before');
    return { chevron: cs.borderRightColor, text: getComputedStyle(el).color };
  });
  expect(style.chevron).toBe(style.text);
  const border = await page.locator('ss-more-details details').evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(Number.parseFloat(border)).toBeGreaterThanOrEqual(1);
});
