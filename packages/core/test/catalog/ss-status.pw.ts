/**
 * ss-status component tests. Contract: docs/accessibility.md §5.11 and §4, config §10B
 * (ANNOUNCE_MIN_GAP_MS 250, polite, one region). The fixture registers the catalog with 250.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, reflowMatrix } from './harness';

const GAP_MS = 250; // config-and-thresholds.md §10B ANNOUNCE_MIN_GAP_MS (test oracle)

const HEADING: FixtureSpec = { tag: 'ss-heading', attrs: { level: '1', text: 'Your booking' } };
const SPECS: readonly FixtureSpec[] = [
  HEADING,
  { tag: 'ss-status', attrs: { message: 'We are checking whether your booking went through. This can take a few seconds.' } },
  { tag: 'p', text: 'You can keep this page open.' },
];
const EMPTY: readonly FixtureSpec[] = [HEADING, { tag: 'ss-status' }];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: a single status region with the message', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [HEADING, { tag: 'ss-status', attrs: { message: 'Checking your booking.' } }],
  });
  // VERIFY IN PLAYWRIGHT: toMatchAriaSnapshot exists (>= 1.49) and renders the status role.
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your booking" [level=1]
    - status: Checking your booking.
  `);
});

test('markup: one <div role="status"> in the host, present and empty before any message', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: EMPTY });
  const info = await page.locator('ss-status').evaluate((host) => {
    const region = host.firstElementChild;
    return {
      children: host.children.length,
      tag: region?.tagName ?? null,
      role: region?.getAttribute('role') ?? null,
      text: region?.textContent ?? null,
      display: region === null || region === undefined ? null : getComputedStyle(region).display,
      height: region?.getBoundingClientRect().height ?? null,
    };
  });
  expect(info).toEqual({ children: 1, tag: 'DIV', role: 'status', text: '', display: 'block', height: 0 });
  // Empty but still in the accessibility tree: never display:none (A11Y 4, 8A).
  await expect(page.getByRole('status')).toHaveCount(1);
});

for (const mode of MODES) {
  test(`box: padding is the mode gap, border kept (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const box = await page.getByRole('status').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { padding: cs.paddingTop, border: cs.borderTopStyle, borderWidth: cs.borderTopWidth };
    });
    expect(box).toEqual({ padding: `${EXPECTED[mode].gap}px`, border: 'solid', borderWidth: '1px' });
  });
}

test('forced colours: border stays visible around a non-empty status', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const border = await page
    .getByRole('status')
    .evaluate((el) => ({ style: getComputedStyle(el).borderTopStyle, width: parseFloat(getComputedStyle(el).borderTopWidth) }));
  expect(border.style).not.toBe('none');
  expect(border.width).toBeGreaterThanOrEqual(1);
});

test('updates: first applies at once, rapid ones collapse to the newest, applied >= 250 ms apart', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: EMPTY });
  const result = await page.evaluate(async (gap) => {
    const status = document.querySelector('ss-status');
    const region = status?.querySelector('[role="status"]');
    if (!status || !region) throw new Error('ss-status not mounted');
    const seen: { text: string; at: number }[] = [];
    new MutationObserver(() => seen.push({ text: region.textContent ?? '', at: performance.now() })).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
    status.message = 'A';
    const immediately = region.textContent;
    status.message = 'B';
    status.message = 'C';
    const stillA = region.textContent;
    await new Promise((resolve) => setTimeout(resolve, gap * 3));
    return { immediately, stillA, seen };
  }, GAP_MS);
  expect(result.immediately).toBe('A');
  expect(result.stillA).toBe('A');
  expect(result.seen.map((s) => s.text)).toEqual(['A', 'C']);
  const [first, second] = result.seen;
  if (first === undefined || second === undefined) throw new Error('missing updates');
  expect(second.at - first.at).toBeGreaterThanOrEqual(GAP_MS - 5); // 5 ms: observer timestamp jitter
});

test('an update after a quiet gap applies immediately', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: EMPTY });
  const texts = await page.evaluate(async (gap) => {
    const status = document.querySelector('ss-status');
    const region = status?.querySelector('[role="status"]');
    if (!status || !region) throw new Error('ss-status not mounted');
    status.message = 'First';
    await new Promise((resolve) => setTimeout(resolve, gap + 50));
    status.message = 'Second';
    return region.textContent;
  }, GAP_MS);
  expect(texts).toBe('Second');
});

test('clear() empties at once and drops a waiting update', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: EMPTY });
  const after = await page.evaluate(async (gap) => {
    const status = document.querySelector('ss-status');
    const region = status?.querySelector('[role="status"]');
    if (!status || !region) throw new Error('ss-status not mounted');
    status.message = 'A';
    status.message = 'B'; // waits for the gap
    status.clear();
    const right = region.textContent;
    await new Promise((resolve) => setTimeout(resolve, gap * 2));
    return { right, later: region.textContent, attribute: status.getAttribute('message') };
  }, GAP_MS);
  expect(after).toEqual({ right: '', later: '', attribute: null });
});

test('the same text again does not touch the DOM (no double announcement)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: EMPTY });
  const mutations = await page.evaluate(async (gap) => {
    const status = document.querySelector('ss-status');
    const region = status?.querySelector('[role="status"]');
    if (!status || !region) throw new Error('ss-status not mounted');
    let count = 0;
    new MutationObserver((records) => (count += records.length)).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    status.message = 'Still working.';
    await new Promise((resolve) => setTimeout(resolve, gap + 50));
    status.message = 'Still working.';
    await new Promise((resolve) => setTimeout(resolve, gap + 50));
    return count;
  }, GAP_MS);
  expect(mutations).toBe(1);
});

test('text stays until replaced: no auto-dismiss (accessibility.md §8A)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [HEADING, { tag: 'ss-status', attrs: { message: 'Still working.' } }],
  });
  await page.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), 1500);
  await expect(page.getByRole('status')).toHaveText('Still working.');
});

test('message text is inert: markup is shown as text, never parsed (R4)', async ({ page }, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [HEADING, { tag: 'ss-status', attrs: { message: hostile } }],
  });
  const region = page.getByRole('status');
  await expect(region).toHaveText(hostile);
  expect(await region.evaluate((el) => el.children.length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

// D-53 (SC 4.1.3): a live region that already holds text when it enters the accessibility tree
// is not announced by most screen readers. The region must be seen EMPTY first, then filled.
test('mounted with a message: the region enters the tree empty, the text follows (D-53)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [HEADING] });
  const result = await page.evaluate(async () => {
    const status = document.createElement('ss-status');
    status.setAttribute('message', 'Booking confirmed.'); // attribute first, as a renderer does
    document.querySelector('main')?.append(status);
    const region = status.querySelector('[role="status"]');
    if (!region) throw new Error('no region');
    const atInsert = region.textContent;
    await new Promise<void>((done) => queueMicrotask(done));
    const afterMicrotask = region.textContent;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    return { atInsert, afterMicrotask, later: region.textContent, attribute: status.message };
  });
  expect(result).toEqual({
    atInsert: '',
    afterMicrotask: '',
    later: 'Booking confirmed.',
    attribute: 'Booking confirmed.',
  });
});

test('mounted through the fixture: the first mutation of the region is the text, after it was empty', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [HEADING] });
  const seen = await page.evaluate(async () => {
    const texts: string[] = [];
    const observer = new MutationObserver(() => {
      const region = document.querySelector('ss-status [role="status"]');
      if (region) texts.push(region.textContent ?? '');
    });
    observer.observe(document.querySelector('main') ?? document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    window.ssFixture.mount([
      { tag: 'ss-heading', attrs: { level: '1', text: 'Your booking' } },
      { tag: 'ss-status', attrs: { message: 'Booking confirmed.' } },
    ]);
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))),
    );
    observer.disconnect();
    return texts;
  });
  // The region was observed empty (insert) and later holds the text; it never appears pre-filled.
  expect(seen[0]).toBe('');
  expect(seen.at(-1)).toBe('Booking confirmed.');
});

test('a message changed before the region was seen replaces the initial one (no stale announcement)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [HEADING] });
  const texts = await page.evaluate(async () => {
    const status = document.createElement('ss-status');
    status.setAttribute('message', 'Old text.');
    document.querySelector('main')?.append(status);
    const region = status.querySelector('[role="status"]');
    if (!region) throw new Error('no region');
    const seen: string[] = [];
    new MutationObserver(() => seen.push(region.textContent ?? '')).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    status.message = 'New text.';
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))),
    );
    return seen;
  });
  expect(texts).toEqual(['New text.']);
});

test('clear() before the region was seen leaves it empty', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [HEADING] });
  const text = await page.evaluate(async () => {
    const status = document.createElement('ss-status');
    status.setAttribute('message', 'Soon gone.');
    document.querySelector('main')?.append(status);
    status.clear();
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))),
    );
    return status.querySelector('[role="status"]')?.textContent;
  });
  expect(text).toBe('');
});

test('removed and re-added before the region was seen: the message still arrives', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [HEADING] });
  const text = await page.evaluate(async () => {
    const main = document.querySelector('main');
    const status = document.createElement('ss-status');
    status.setAttribute('message', 'Moved but kept.');
    main?.append(status);
    status.remove();
    main?.append(status);
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))),
    );
    return status.querySelector('[role="status"]')?.textContent;
  });
  expect(text).toBe('Moved but kept.');
});
