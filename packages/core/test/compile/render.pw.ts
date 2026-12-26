/**
 * compile/render + mount + commit with the real catalog, in Chromium, Firefox and WebKit:
 * focus on the new h1, the original page untouched, stale commits dropped, one live region,
 * "Part n of m", taps that carry their action, and axe on the shaped screens.
 * Run: npx playwright test -c packages/core/test/compile/playwright.config.ts
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ShowResult, ShowSpec } from './fixture/entry';

const url = (dir: string): string => encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir.replaceAll('\\', '/')}/fixture/index.html`);
test.beforeEach(async ({ page }, info) => {
  await page.goto(url(info.project.testDir));
});

const copy = {
  'step.room.title': { text: '⟦N1⟧ rooms are free', params: ['count'] },
  'step.room.card.price': { text: '⟦N1⟧ a night', params: ['pricePerNight'] },
  'step.room.more': { text: 'More rooms (⟦N1⟧)', params: ['count'] },
  'review.title': { text: 'Check your booking', noModel: true },
  'review.group.stay': { text: 'Your stay', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.cleaning': { text: 'Cleaning fee', noModel: true },
  'review.total': { text: 'Total', noModel: true },
};
const rooms = Array.from({ length: 5 }, (_, i) => ({ id: `r${i + 1}`, name: `Room ${i + 1}`, pricePerNight: 4200 + i }));
const data = { search_rooms: { count: 5, rooms }, quote: { roomName: 'Garden room', cleaningFee: 600, total: 9000 } };
const base = { v: 2, catalog: '0.4.0', step: 'choose_room', class: 'C3', moreDetails: [], source: 'live' } as const;
const h1 = { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } };
const cards = {
  c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$data.search_rooms.rooms', limit: 3,
  item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' },
};
const more = { c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count', params: { N1: '$hidden.count' } };
// Plans are written as loose JSON; the compiler's own validation is what judges them.
const asPlan = (p: object): ShowSpec['plan'] => p as ShowSpec['plan'];
const roomsPlan = asPlan({ ...base, nodes: [h1, cards, more] });
const reviewPlan = asPlan({
  ...base, step: 'review',
  nodes: [
    { c: 'ss-heading', level: 1, text: 'review.title' },
    { c: 'ss-review', groups: [{ id: 'stay', label: 'review.group.stay', lines: [
      { term: 'review.room', value: '$data.quote.roomName' },
      { term: 'review.cleaning', value: '$data.quote.cleaningFee', kind: 'price' },
      { term: 'review.total', value: '$data.quote.total', kind: 'total' },
    ], change: { label: 'action.change.label', action: '$flow.change' } }] },
    { c: 'ss-button', label: 'action.next.label', variant: 'primary', bind: { action: '$flow.next' } },
  ],
});

// The spec crosses to the page as JSON text: Playwright's argument typing recurses without end on ScreenPlan.
const run = (page: Page, spec: object): Promise<ShowResult> =>
  page.evaluate((json) => window.ssRender.show(JSON.parse(json) as ShowSpec), JSON.stringify(spec));
const show = (page: Page, plan: ShowSpec['plan'], generation: number): Promise<ShowResult> =>
  run(page, { plan, copy, data, generation });
const active = (page: Page): Promise<string> =>
  page.evaluate(() => `${document.activeElement?.tagName}|${document.activeElement?.closest('main')?.id}|${document.activeElement?.textContent}`);

test('commit shows the shaped screen, hides the original and focuses the new h1', async ({ page }) => {
  expect((await show(page, roomsPlan, 1)).outcome).toBe('committed');
  await expect(page.locator('#ss-root')).toBeVisible();
  await expect(page.locator('#original')).toBeHidden();
  expect(await active(page)).toBe('H1|ss-root|5 rooms are free');
  await expect(page.locator('#ss-root h1')).toHaveCount(1);
  await expect(page.locator('#ss-root ss-status')).toHaveCount(1);
  await expect(page.locator('#ss-root [data-ss-screen] > ss-choice-cards li')).toHaveCount(3);
  await expect(page.locator('#ss-root ss-more-details ss-choice-cards li')).toHaveCount(2); // the hidden ones, one step away
  await expect(page.locator('#ss-root ss-more-details summary')).toHaveText('More rooms (2)');
});

test('every commit moves focus to its own h1, once', async ({ page }) => {
  await show(page, roomsPlan, 1);
  await page.locator('#ss-root ss-button, #ss-root button').first().focus();
  expect((await show(page, reviewPlan, 2)).outcome).toBe('committed');
  expect(await active(page)).toBe('H1|ss-root|Check your booking');
});

test('the original page is never mutated: only `hidden` changes, and focus leaves no tabindex behind', async ({ page }) => {
  const before = await page.locator('#original').evaluate((m) => m.innerHTML);
  await show(page, roomsPlan, 1);
  await page.evaluate(() => window.ssRender.showOriginal(2));
  await expect(page.locator('#original')).toBeVisible();
  await expect(page.locator('#ss-root')).toBeHidden();
  expect(await active(page)).toBe('H1|original|Original page');
  await page.locator('#original button').focus(); // blur the h1
  expect(await page.locator('#original').evaluate((m) => m.innerHTML)).toBe(before);
});

test('a screen finished after a newer one is dropped, and one finished after "show original" too', async ({ page }) => {
  expect((await show(page, reviewPlan, 5)).outcome).toBe('committed');
  expect((await show(page, roomsPlan, 4)).outcome).toBe('stale');
  await expect(page.locator('#ss-root h1')).toHaveText('Check your booking');
  await page.evaluate(() => window.ssRender.showOriginal(6));
  expect((await show(page, roomsPlan, 5)).outcome).toBe('stale');
  await expect(page.locator('#ss-root')).toBeHidden();
});

test('a split step shows "Part n of m" right after the h1 (D-64)', async ({ page }) => {
  await show(page, asPlan({ ...roomsPlan, page: { index: 1, count: 3 } }), 1);
  await expect(page.locator('#ss-root [data-ss-part]')).toHaveText('Part 2 of 3');
  const order = await page.locator('#ss-root [data-ss-screen]').evaluate((d) => [...d.children].slice(0, 2).map((c) => c.tagName.toLowerCase()));
  expect(order).toEqual(['ss-heading', 'ss-text-block']);
});

test('announce writes the one status region, and only through resolved text', async ({ page }) => {
  await show(page, roomsPlan, 1);
  await page.evaluate(() => window.ssRender.announce('Room 2 chosen'));
  await expect(page.locator('#ss-root [role="status"]')).toHaveText('Room 2 chosen');
  await expect(page.locator('#ss-root [role="status"], #ss-root [aria-live]')).toHaveCount(1);
});

test('taps carry the action and field names for the intent layer, and no values', async ({ page }) => {
  await show(page, roomsPlan, 1);
  await expect(page.locator('ss-choice-cards').first()).toHaveAttribute('data-ss-action', 'choose');
  const chosen = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('ss-choose', (e) => resolve((e as CustomEvent<{ value: string }>).detail.value), { once: true });
        (document.querySelectorAll('ss-choice-cards button')[1] as HTMLElement).click();
      }),
  );
  expect(chosen).toBe('r2');
  await show(page, reviewPlan, 2);
  await expect(page.locator('ss-review')).toHaveAttribute('data-ss-change', '{"stay":"change"}');
  await expect(page.locator('ss-button[variant="primary"]')).toHaveAttribute('data-ss-action', 'next');
  const group = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('ss-review-change', (e) => resolve((e as CustomEvent<{ group: string }>).detail.group), { once: true });
        (document.querySelector('ss-review button') as HTMLElement).click();
      }),
  );
  expect(group).toBe('stay');
});

test('a group name makes its Change button unique: "Change Your stay" (D-84, D-95)', async ({ page }) => {
  await show(page, reviewPlan, 1);
  await expect(page.locator('ss-review button', { hasText: 'Change' })).toHaveText('Change Your stay');
});

test('pre-fill: each real control starts with the answer it is given; a personal one comes only through the vault (D-150)', async ({ page }) => {
  const plan = asPlan({
    ...base, step: 'details',
    nodes: [
      { c: 'ss-heading', level: 1, text: 'details.title' },
      { c: 'ss-text', label: 'details.name', bind: { field: 'guestName' } },
      { c: 'ss-stepper', label: 'details.nights', min: 1, max: 9, bind: { field: 'nights' } },
      { c: 'ss-date', label: 'details.when', bind: { field: 'checkIn' } },
      { c: 'ss-choice-list', legend: 'details.size', mode: 'radio', bind: { field: 'size' }, options: [{ value: 'single', label: 'details.single' }, { value: 'double', label: 'details.double' }] },
    ],
  });
  const text = (t: string): { text: string } => ({ text: t });
  const detailsCopy = {
    'details.title': text('Your details'), 'details.name': text('Name'), 'details.nights': text('Nights'),
    'details.when': text('Arrive'), 'details.size': text('Bed'), 'details.single': text('Single'), 'details.double': text('Double'),
  };
  const canary = 'zq9-vault-canary';
  const values = (): Promise<string[]> =>
    page.evaluate(() => ['ss-text', 'ss-stepper', 'ss-date', 'ss-choice-list'].map((t) => (document.querySelector(`#ss-root ${t}`) as HTMLInputElement).value));
  const answers = { guestName: { $vault: 'guestName' }, nights: 3, checkIn: '2027-03-14', size: 'double' };
  const out = await run(page, { plan, copy: detailsCopy, data: {}, generation: 1, answers, vaultValues: { guestName: canary } });
  expect(out.outcome).toBe('committed');
  expect(await values()).toEqual([canary, '3', '2027-03-14', 'double']);
  // The same screen with no answers starts empty, as before.
  expect((await run(page, { plan, copy: detailsCopy, data: {}, generation: 2 })).outcome).toBe('committed');
  expect(await values()).toEqual(['', '', '', '']);
  // A pointer the vault no longer holds fills nothing, and the screen still shows.
  expect((await run(page, { plan, copy: detailsCopy, data: {}, generation: 3, answers, vaultValues: {} })).outcome).toBe('committed');
  expect((await values())[0]).toBe('');
});

test('mount refuses an element the catalog does not define, and a tree without one h1', async ({ page }) => {
  const errors = await page.evaluate(() => [
    window.ssRender.mountTree({ tag: 'div', attrs: {}, children: [{ tag: 'ss-nope', attrs: {} }] }),
    window.ssRender.mountTree({ tag: 'div', attrs: {}, children: [{ tag: 'ss-status', attrs: {} }] }),
  ]);
  expect(errors).toEqual([['ss-nope is not defined in this document'], ['a screen has one h1']]);
});

test('render faults leave the page as it was', async ({ page }) => {
  const r = await run(page, { plan: roomsPlan, copy, data: {}, generation: 1 });
  expect(r.outcome).toBe('render-error');
  await expect(page.locator('#original')).toBeVisible();
  await expect(page.locator('#ss-root')).toBeHidden();
});

for (const [name, plan] of [['rooms', roomsPlan], ['review', reviewPlan]] as const) {
  test(`axe finds no violation and nothing undecided on the ${name} screen`, async ({ page }) => {
    await show(page, plan, 1);
    await page.addScriptTag({ url: new URL('./dist/axe.min.js', page.url()).href });
    const r = await page.evaluate(() =>
      (window as unknown as { axe: { run(c: Element): Promise<{ violations: { id: string }[]; incomplete: { id: string }[] }> } }).axe.run(
        document.getElementById('ss-root') as Element,
      ),
    );
    expect(r.violations.map((v) => v.id)).toEqual([]);
    expect(r.incomplete.map((v) => v.id)).toEqual([]);
  });
}
