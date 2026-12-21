/**
 * ss-button component tests. Contract: docs/accessibility.md §5.1 (+ §8A). Run: see playwright.config.ts.
 * Oracles: docs/config-and-thresholds.md §5 (sizes, ring), docs/assets.md §9A (widths).
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import {
  axeMatrix,
  EXPECTED,
  MODES,
  openFixture,
  readFocusRing,
  reflowMatrix,
  rootToken,
} from './harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Choose your room' } },
  { tag: 'ss-button', attrs: { label: 'Choose Garden room', variant: 'primary' } },
  { tag: 'ss-button', attrs: { label: 'Back' } },
  { tag: 'ss-button', attrs: { label: 'Show every room with its price and cancellation terms', 'full-width': '' } },
  { tag: 'ss-button', attrs: { label: 'Book room', disabled: '', 'described-by': 'reason' } },
  { tag: 'p', attrs: { id: 'reason' }, text: 'Pick a date first.' },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: role, name, state and description', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // VERIFY IN PLAYWRIGHT: toMatchAriaSnapshot exists (>= 1.49) and renders paragraph roles.
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Choose your room" [level=1]
    - button "Choose Garden room"
    - button "Back"
    - button "Show every room with its price and cancellation terms"
    - button "Book room" [disabled]
    - paragraph: Pick a date first.
  `);
  await expect(page.getByRole('button', { name: 'Book room', exact: true })).toHaveAccessibleDescription(
    'Pick a date first.',
  );
});

test('markup: one native button per ss-button, no ARIA overrides, no icon-only mode', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const hosts = await page.locator('ss-button').evaluateAll((els) =>
    els.map((host) => {
      const inner = host.firstElementChild;
      return {
        children: host.children.length,
        tag: inner?.tagName ?? null,
        type: inner?.getAttribute('type') ?? null,
        role: inner?.getAttribute('role') ?? null,
        label: inner?.getAttribute('aria-label') ?? null,
        hostRole: host.getAttribute('role'),
        text: (inner?.textContent ?? '').trim().length > 0,
      };
    }),
  );
  expect(hosts).toHaveLength(4);
  for (const h of hosts) {
    expect(h).toEqual({ children: 1, tag: 'BUTTON', type: 'button', role: null, label: null, hostRole: null, text: true });
  }
});

for (const mode of MODES) {
  test(`keyboard: Tab order, Enter, Space, focus ring (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const choose = page.getByRole('button', { name: 'Choose Garden room', exact: true });
    const back = page.getByRole('button', { name: 'Back', exact: true });
    const wide = page.getByRole('button', { name: /^Show every room/ });

    await page.keyboard.press('Tab');
    await expect(choose).toBeFocused();

    const ring = await readFocusRing(choose);
    expect(ring.focusVisible).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);

    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => window.ssFixture.clicks)).toBe(2);

    await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(wide).toBeFocused();
  });

  test(`size and width (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const main = await page.locator('main').boundingBox();
    const back = await page.getByRole('button', { name: 'Back', exact: true }).boundingBox();
    const wide = await page.getByRole('button', { name: /^Show every room/ }).boundingBox();
    if (main === null || back === null || wide === null) throw new Error('missing bounding box');

    // A11Y 5.1: height >= --ss-target; CT 5 / CT 4: 44 px lean, 64 px large and one step.
    expect(back.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    expect(await rootToken(page, '--ss-target')).toBe(`${EXPECTED[mode].target}px`);
    // The full-width option fills the row in every mode.
    expect(wide.width).toBeGreaterThan(main.width - 2 * EXPECTED[mode].gap - 1);
    if (mode === 'lean') {
      // AS 9A: content width + 24 px padding, so "Back" is a short button.
      expect(back.width).toBeLessThan(main.width / 2);
    } else {
      // AS 9A: full width in large and one-step (>= 320 px at desktop widths).
      expect(back.width).toBeGreaterThanOrEqual(320);
      expect(back.width).toBeGreaterThan(main.width - 2 * EXPECTED[mode].gap - 1);
    }
  });

  test(`forced colours keep a visible border and a Highlight focus ring (${mode})`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openFixture(page, testInfo, { mode, specs: SPECS });
    const buttons = await page.locator('ss-button > button').evaluateAll((els) => {
      const resolve = (colour: string): string => {
        const probe = document.createElement('span');
        probe.style.color = colour;
        document.body.append(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        return resolved;
      };
      const allowed = [
        `${resolve('Canvas')} on ${resolve('CanvasText')}`,
        `${resolve('ButtonFace')} on ${resolve('ButtonText')}`,
      ];
      return els.map((el) => {
        const cs = getComputedStyle(el);
        return {
          style: cs.borderTopStyle,
          width: parseFloat(cs.borderTopWidth),
          pair: `${cs.backgroundColor} on ${cs.color}`,
          allowed,
        };
      });
    });
    for (const b of buttons) {
      expect(b.style).not.toBe('none');
      expect(b.width).toBeGreaterThanOrEqual(1);
      // Matched system-colour pairs only: a Highlight fill gets a Canvas text backplate in
      // Chromium and hides the label (screenshot-verified), so it must never come back.
      expect(b.allowed).toContain(b.pair);
    }
    // Primary is told apart from secondary by a thicker border, not by colour.
    expect(buttons[0]?.width ?? 0).toBeGreaterThan(buttons[1]?.width ?? Number.POSITIVE_INFINITY);
    await page.keyboard.press('Tab');
    const ring = await readFocusRing(page.getByRole('button', { name: 'Choose Garden room', exact: true }));
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);
  });
}

test('high-contrast theme: 2 px border and 4 px focus ring in every mode', async ({ page }, testInfo) => {
  for (const mode of MODES) {
    await openFixture(page, testInfo, { mode, theme: 'high-contrast', specs: SPECS });
    const border = await page
      .getByRole('button', { name: 'Back', exact: true })
      .evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(border).toBe('2px'); // AS 4B
    await page.keyboard.press('Tab');
    const ring = await readFocusRing(page.getByRole('button', { name: 'Choose Garden room', exact: true }));
    expect(ring.width).toBe('4px'); // PROPOSED: no "larger" number is documented (see tokens.css)
  }
});

// D-55: disabled = aria-disabled. The button stays a tab stop (focus is never lost when a
// focused button becomes disabled) and its reason (described-by) is reachable by Tab.
for (const mode of MODES) {
  test('disabled: stays a tab stop with a visible ring, presses ignored, reason described (' + mode + ')', async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const book = page.getByRole('button', { name: 'Book room', exact: true });
    await page.keyboard.press('Tab'); // Choose
    await page.keyboard.press('Tab'); // Back
    await page.keyboard.press('Tab'); // Show every room
    await page.keyboard.press('Tab'); // Book room (disabled, but focusable)
    await expect(book).toBeFocused();
    await expect(book).toHaveAttribute('aria-disabled', 'true');
    await expect(book).toHaveAccessibleDescription('Pick a date first.');
    const ring = await readFocusRing(book);
    expect(ring.focusVisible).toBe(true);
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);

    // Enter, Space and a mouse click do nothing: no click event reaches the page.
    const before = await page.evaluate(() => window.ssFixture.clicks);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(book).toBeFocused(); // pressing keys on it never moves focus away
    // Last: Safari does not focus a button on a mouse press, so a click may blur it there.
    await book.click({ force: true });
    expect(await page.evaluate(() => window.ssFixture.clicks)).toBe(before);
  });
}

test('disabled: markup is aria-disabled, never the native disabled attribute', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const attrs = await page.getByRole('button', { name: 'Book room', exact: true }).evaluate((el) => ({
    native: el.hasAttribute('disabled'),
    aria: el.getAttribute('aria-disabled'),
    describedBy: el.getAttribute('aria-describedby'),
  }));
  expect(attrs).toEqual({ native: false, aria: 'true', describedBy: 'reason' });
  // An enabled button carries no aria-disabled at all (not "false").
  const enabled = await page.getByRole('button', { name: 'Back', exact: true }).getAttribute('aria-disabled');
  expect(enabled).toBeNull();
});

test('disabled: disabling the focused button keeps focus on it; enabling restores presses', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement & { disabled: boolean }>('ss-button');
    if (host === null) throw new Error('no ss-button');
    host.focus();
    const focusedBefore = document.activeElement?.tagName;
    host.disabled = true;
    const afterDisable = document.activeElement?.textContent ?? null;
    const clicksBefore = window.ssFixture.clicks;
    host.click();
    const swallowed = window.ssFixture.clicks === clicksBefore;
    host.disabled = false;
    host.click();
    const fired = window.ssFixture.clicks === clicksBefore + 1;
    const ariaAfter = host.querySelector('button')?.getAttribute('aria-disabled') ?? null;
    return { focusedBefore, afterDisable, swallowed, fired, ariaAfter };
  });
  expect(result).toEqual({
    focusedBefore: 'BUTTON',
    afterDisable: 'Choose Garden room',
    swallowed: true,
    fired: true,
    ariaAfter: null,
  });
});

test('disabled: a listener on the host or an ancestor never sees a press', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const seen = await page.evaluate(() => {
    const book = document.querySelectorAll('ss-button')[3];
    if (book === undefined) throw new Error('fixture button missing');
    let count = 0;
    book.addEventListener('click', () => (count += 1));
    document.body.addEventListener('click', () => (count += 1));
    (book as HTMLElement).click();
    book.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return count;
  });
  expect(seen).toBe(0);
});

test('reduced motion: token flips and no transition is defined', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  expect(await rootToken(page, '--ss-motion')).toBe('full');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await rootToken(page, '--ss-motion')).toBe('reduced');
  const durations = await page
    .locator('ss-button > button')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).transitionDuration));
  expect(new Set(durations)).toEqual(new Set(['0s']));
});

test('host API: label, disabled, focus() and click() act on the native button', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const [choose, , , book] = document.querySelectorAll('ss-button');
    if (choose === undefined || book === undefined) throw new Error('fixture buttons missing');
    const host = choose as HTMLElement & { label: string; disabled: boolean };
    const guarded = book as HTMLElement & { disabled: boolean };
    host.label = 'Choose Sea view room';
    host.focus();
    const focusedName = document.activeElement?.textContent ?? null;
    const before = window.ssFixture.clicks;
    guarded.click(); // disabled: must not fire
    const afterDisabled = window.ssFixture.clicks;
    guarded.disabled = false;
    guarded.click();
    const afterEnabled = window.ssFixture.clicks;
    return { focusedName, blocked: afterDisabled === before, fired: afterEnabled === before + 1 };
  });
  expect(result).toEqual({ focusedName: 'Choose Sea view room', blocked: true, fired: true });
});

test('label text is inert: markup in a label is shown as text, never parsed (R4)', async ({ page }, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [
      { tag: 'ss-heading', attrs: { level: '1', text: 'Test' } },
      { tag: 'ss-button', attrs: { label: hostile } },
    ],
  });
  const button = page.locator('ss-button > button');
  await expect(button).toHaveText(hostile);
  expect(await button.evaluate((el) => el.children.length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
