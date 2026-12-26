/**
 * ss-chart (T-251, accessibility.md §5.12): summary first, an aria-hidden drawing, then the data table. axe in every
 * mode and theme, reflow, the order, what a screen reader gets, that colour is never alone, untrusted data, no motion.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { axeMatrix, openFixture, reflowMatrix } from '../../packages/core/test/catalog/harness';

const DATA = {
  labels: ['Week 1', 'Week 2', 'Week 3'],
  series: [
    { name: 'Garden room', values: [4, 6, 3] },
    { name: 'Sea view room', values: [2, 5, 7] },
  ],
};
const chart = (attrs: Record<string, string>, data: unknown): FixtureSpec => ({ tag: 'ss-chart', attrs, props: { data } });
const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Rooms taken this month' } },
  chart({ caption: 'Rooms taken by week', category: 'Week' }, DATA),
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('the order is summary, then the drawing (hidden from assistive technology), then the table', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const facts = await page.locator('ss-chart figure').evaluate((figure) => ({
    order: [...figure.children].map((c) => c.tagName.toLowerCase()),
    hidden: figure.querySelector('.ss-chart-visual')?.getAttribute('aria-hidden'),
    svgs: [...figure.querySelectorAll('svg')].map((s) => s.getAttribute('aria-hidden')),
    caption: figure.querySelector('table caption')?.textContent,
    scopes: [...figure.querySelectorAll('th')].map((th) => th.getAttribute('scope')),
  }));
  expect(facts.order).toEqual(['figcaption', 'p', 'div', 'table']);
  expect(facts.hidden).toBe('true');
  expect(new Set(facts.svgs)).toEqual(new Set(['true']));
  expect(facts.caption).toBe('Rooms taken by week');
  expect(facts.scopes).toEqual(['col', 'col', 'col', 'row', 'row', 'row']);
});

test('a screen reader gets the summary and the table, not the drawing or its duplicate numbers', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  const tree = await page.locator('main').ariaSnapshot();
  expect(tree).toContain('table');
  expect(tree).toContain('Highest: Week 3: 7. Lowest: Week 1: 2.');
  expect(tree).not.toMatch(/\bimg\b/);
  expect(tree).not.toContain('Garden room: 4'); // the visible "name: value" beside a bar is in the hidden drawing only
});

test('the summary: the caller\'s words replace the generated sentence, which uses the highest and lowest value only', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [chart({ caption: 'Rooms', summary: 'Week 3 was the busiest.' }, DATA)] });
  await expect(page.locator('ss-chart .ss-chart-summary')).toHaveText('Week 3 was the busiest.');
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [chart({ caption: 'Rooms' }, DATA)] });
  await expect(page.locator('ss-chart .ss-chart-summary')).toHaveText('Highest: Week 3: 7. Lowest: Week 1: 2.');
});

test('colour is never alone: each series has its own fill pattern and its name beside every value', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const facts = await page.locator('ss-chart').evaluate((host) => {
    const fills = [...host.querySelectorAll('.ss-chart-bar-rect')].map((r) => r.getAttribute('fill'));
    const patterns = [...host.querySelectorAll('pattern')].map((p) => p.children.length);
    const values = [...host.querySelectorAll('.ss-chart-value')].map((v) => v.textContent);
    return { distinct: new Set(fills).size, patterns, values };
  });
  expect(facts.distinct).toBe(2);
  expect(facts.patterns).toEqual([1, 2]); // the second series has stripes on top of its base
  expect(facts.values.slice(0, 2)).toEqual(['Garden room: 4', 'Sea view room: 2']);
});

test('a bar is as long as its value over the largest value', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const widths = await page.locator('ss-chart .ss-chart-bar-rect').evaluateAll((rects) => rects.map((r) => parseFloat(r.getAttribute('width') ?? '0')));
  expect(widths[0]).toBeCloseTo((4 / 7) * 100, 5); // Week 1, Garden room
  expect(Math.max(...widths)).toBeCloseTo(100, 5); // 7 is the largest
});

test('untrusted data: markup stays text; a value that is not a number is "no value"; a negative one draws no bar', async ({ page }, testInfo) => {
  const data = { labels: ['<img src=x onerror=alert(1)>', 'B'], series: [{ name: 'S', values: ['x', -3] }, { name: 'T', values: [5, null] }] };
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [chart({ caption: 'Test' }, data)] });
  const facts = await page.locator('ss-chart').evaluate((host) => ({
    images: host.querySelectorAll('img').length,
    label: host.querySelector('.ss-chart-label')?.textContent,
    cells: [...host.querySelectorAll('tbody td')].map((c) => c.textContent),
    widths: [...host.querySelectorAll('.ss-chart-bar-rect')].map((r) => r.getAttribute('width')),
  }));
  expect(facts.images).toBe(0);
  expect(facts.label).toBe('<img src=x onerror=alert(1)>');
  expect(facts.cells).toEqual(['no value', '5', '-3', 'no value']);
  expect(facts.widths).toEqual(['0%', '100%', '0%', '0%']);
});

test('no data: one sentence, no drawing and no table', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [chart({ caption: 'Empty' }, {})] });
  await expect(page.locator('ss-chart .ss-chart-summary')).toHaveText('There is no data to show.');
  await expect(page.locator('ss-chart table, ss-chart svg')).toHaveCount(0);
});

test('assigning data again redraws from scratch', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-chart tbody tr')).toHaveCount(3);
  await page.locator('ss-chart').evaluate((host) => Reflect.set(host, 'data', { labels: ['Only'], series: [{ name: 'S', values: [9] }] }));
  await expect(page.locator('ss-chart tbody tr')).toHaveCount(1);
  await expect(page.locator('ss-chart .ss-chart-summary')).toHaveText('Only value: Only: 9.');
});

test('no motion: nothing animates or transitions, with or without a reduced-motion preference', async ({ page }, testInfo) => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    const found = await page.locator('ss-chart').evaluate((host) => {
      const moving = [...host.querySelectorAll('*')].filter((el) => {
        const cs = getComputedStyle(el);
        return parseFloat(cs.transitionDuration) > 0 || (cs.animationName !== 'none' && parseFloat(cs.animationDuration) > 0);
      });
      return { moving: moving.length, running: document.getAnimations().length };
    });
    expect(found, reducedMotion).toEqual({ moving: 0, running: 0 });
  }
});
