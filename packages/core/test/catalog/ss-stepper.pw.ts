/**
 * ss-stepper component tests. Contract: docs/accessibility.md §5.5 (+ §8A). Run: see playwright.config.ts.
 * Oracles: docs/config-and-thresholds.md §5 (sizes, ring), docs/accessibility.md §5.1/§5.5.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

const RANGE = 'Between 1 and 6 nights.';
const ERROR = 'Enter how many rooms.';
const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Choose your stay' } },
  {
    tag: 'ss-stepper',
    attrs: { label: 'Number of nights', name: 'nights', value: '2', min: '1', max: '6', hint: RANGE, required: '' },
  },
  { tag: 'ss-stepper', attrs: { label: 'Guests', name: 'guests', value: '1', min: '1', max: '4' } },
  { tag: 'ss-stepper', attrs: { label: 'Rooms', name: 'rooms', min: '1', required: '', error: ERROR } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: label, value, buttons, description and state', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Choose your stay" [level=1]
    - paragraph: ${RANGE}
    - button "Decrease Number of nights"
    - spinbutton "Number of nights": "2"
    - button "Increase Number of nights"
    - button "Decrease Guests"
    - spinbutton "Guests (optional)": "1"
    - button "Increase Guests"
    - paragraph: This is the lowest value.
    - paragraph: "Error: ${ERROR}"
    - button "Decrease Rooms"
    - spinbutton "Rooms"
    - button "Increase Rooms"
  `);
  const nights = page.getByRole('spinbutton', { name: 'Number of nights' });
  await expect(nights).toHaveAccessibleDescription(RANGE);
  await expect(nights).toHaveAttribute('inputmode', 'numeric');
  await expect(nights).toHaveAttribute('min', '1');
  await expect(nights).toHaveAttribute('max', '6');
  const rooms = page.getByRole('spinbutton', { name: 'Rooms' });
  await expect(rooms).toHaveAttribute('aria-invalid', 'true');
  await expect(rooms).toHaveAttribute('required', '');
  await expect(rooms).not.toHaveAttribute('aria-required', /.*/);
  await expect(rooms).toHaveAccessibleDescription(`Error: ${ERROR}`);
});

test('markup: native number input, visible label, two real buttons; names extend the visible text', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const steppers = await page.locator('ss-stepper').evaluateAll((hosts) =>
    hosts.map((host) => {
      const buttons = [...host.querySelectorAll('button')];
      return {
        inputs: host.querySelectorAll('input[type="number"]').length,
        labelFor: host.querySelector('label')?.htmlFor === host.querySelector('input')?.id,
        buttons: buttons.map((b) => ({
          type: b.type,
          visible: b.textContent ?? '',
          name: b.getAttribute('aria-label') ?? '',
        })),
      };
    }),
  );
  expect(steppers).toHaveLength(3);
  for (const s of steppers) {
    expect(s.inputs).toBe(1);
    expect(s.labelFor).toBe(true);
    expect(s.buttons.map((b) => b.type)).toEqual(['button', 'button']);
    expect(s.buttons.map((b) => b.visible)).toEqual(['Decrease', 'Increase']);
    // SC 2.5.3: the accessible name starts with the visible text.
    for (const b of s.buttons) expect(b.name.startsWith(b.visible)).toBe(true);
  }
});

for (const mode of MODES) {
  test(`keyboard: Tab order, buttons, arrow keys, limits, focus ring, sizes (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const decrease = page.getByRole('button', { name: 'Decrease Number of nights', exact: true });
    const increase = page.getByRole('button', { name: 'Increase Number of nights', exact: true });
    const nights = page.getByRole('spinbutton', { name: 'Number of nights' });
    await page.evaluate(() => {
      const w = window as unknown as { events: string[] };
      w.events = [];
      const main = document.querySelector('main');
      for (const type of ['input', 'change']) {
        main?.addEventListener(type, (e) => w.events.push(`${type}:${(e.target as HTMLInputElement).name}`));
      }
    });

    await page.keyboard.press('Tab');
    await expect(decrease).toBeFocused();
    const ring = await readFocusRing(decrease);
    expect(ring.focusVisible).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);

    await page.keyboard.press('Tab');
    await expect(nights).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(increase).toBeFocused();

    // Enter and Space activate the native buttons; each press fires input + change on the page.
    await page.keyboard.press('Enter');
    await expect(nights).toHaveValue('3');
    await page.keyboard.press('Space');
    await expect(nights).toHaveValue('4');
    expect(await page.evaluate(() => (window as unknown as { events: string[] }).events)).toEqual([
      'input:nights',
      'change:nights',
      'input:nights',
      'change:nights',
    ]);

    // Arrow keys in the input are native (contract: "arrow keys in input").
    await page.keyboard.press('Shift+Tab');
    await expect(nights).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(nights).toHaveValue('5');

    // Typing a number is allowed too; the upper limit then marks Increase as unavailable
    // WITHOUT removing it from the tab order or dropping focus.
    await nights.fill('5');
    await page.keyboard.press('Tab');
    await expect(increase).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(nights).toHaveValue('6');
    await expect(increase).toHaveAttribute('aria-disabled', 'true');
    await expect(increase).toBeFocused();
    await expect(increase).toHaveAccessibleDescription(RANGE); // reason text nearby (A11Y 8A)
    // The caller's hint already says why, so the component adds no second reason.
    await expect(page.locator('ss-stepper').first().locator('.ss-limit:not([hidden])')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(nights).toHaveValue('6'); // no change past max
    await expect(decrease).not.toHaveAttribute('aria-disabled', /.*/);

    // The dashed border + muted text make the limit visible without colour.
    expect(await increase.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');

    // A11Y 5.5: buttons are at least --ss-target high; the input too.
    for (const loc of [decrease, increase, nights]) {
      const box = await loc.boundingBox();
      if (box === null) throw new Error('missing bounding box');
      expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    }
  });
}

test('limits on load: Decrease is unavailable at min, both stay available when empty', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const guestsDown = page.getByRole('button', { name: 'Decrease Guests', exact: true });
  await expect(guestsDown).toHaveAttribute('aria-disabled', 'true');
  const guestsUp = page.getByRole('button', { name: 'Increase Guests', exact: true });
  await expect(guestsUp).not.toHaveAttribute('aria-disabled', /.*/);
  // Empty field (Rooms): neither button is marked, and Increase starts at the minimum.
  await expect(page.getByRole('button', { name: 'Decrease Rooms', exact: true })).not.toHaveAttribute(
    'aria-disabled',
    /.*/,
  );
  await guestsDown.click({ force: true }); // aria-disabled: Playwright waits otherwise; the press is ignored
  await expect(page.getByRole('spinbutton', { name: 'Guests' })).toHaveValue('1');
  await page.getByRole('button', { name: 'Increase Rooms', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Rooms' })).toHaveValue('1');
});

test('error path: icon + words + thicker border, described and invalid; clears cleanly', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const nights = page.getByRole('spinbutton', { name: 'Number of nights' });
  const rooms = page.getByRole('spinbutton', { name: 'Rooms' });
  const width = (loc: typeof nights): Promise<string> => loc.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(await width(nights)).toBe('1px');
  expect(await width(rooms)).toBe('3px');
  const error = page.locator('ss-stepper .ss-error:not([hidden])');
  await expect(error).toHaveText(`Error: ${ERROR}`);
  await expect(error.locator('svg')).toHaveAttribute('aria-hidden', 'true');

  await nights.focus();
  await nights.fill('4');
  const host = page.locator('ss-stepper').first();
  await host.evaluate((el) => el.setAttribute('error', 'Choose between 1 and 6 nights.'));
  await expect(nights).toBeFocused();
  await expect(nights).toHaveValue('4');
  await expect(nights).toHaveAccessibleDescription(`${RANGE} Error: Choose between 1 and 6 nights.`);
  await host.evaluate((el) => el.removeAttribute('error'));
  await expect(nights).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(nights).toHaveAccessibleDescription(RANGE);

  await page.evaluate(() => (document.querySelectorAll('ss-stepper')[2] as HTMLElement).focus());
  await expect(rooms).toBeFocused();
});

test('forced colours: borders stay; an error and a limit differ by thickness and dashes', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const info = await page.locator('ss-stepper').evaluateAll((hosts) =>
    hosts.map((host) => {
      const input = getComputedStyle(host.querySelector('input') as HTMLElement);
      const [down] = host.querySelectorAll('button');
      const button = getComputedStyle(down as HTMLElement);
      return { input: input.borderTopWidth, buttonStyle: button.borderTopStyle };
    }),
  );
  expect(info).toEqual([
    { input: '1px', buttonStyle: 'solid' },
    { input: '1px', buttonStyle: 'dashed' }, // Guests is at min
    { input: '3px', buttonStyle: 'solid' },
  ]);
});

test('host API: value get and set; label change renames the buttons', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const host = document.querySelector('ss-stepper') as HTMLElement & { value: string };
    host.value = '5';
    host.setAttribute('label', 'Nights');
    return host.value;
  });
  expect(result).toBe('5');
  await expect(page.getByRole('spinbutton', { name: 'Nights' })).toHaveValue('5');
  await expect(page.getByRole('button', { name: 'Increase Nights', exact: true })).toBeVisible();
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
      { tag: 'ss-stepper', attrs: { label: hostile, hint: hostile, error: hostile } },
    ],
  });
  await expect(page.locator('ss-stepper label')).toHaveText(`${hostile} (optional)`);
  await expect(page.locator('ss-stepper .ss-hint:not(.ss-limit)')).toHaveText(hostile);
  await expect(page.locator('ss-stepper .ss-error')).toHaveText(`Error: ${hostile}`);
  await expect(page.locator('ss-stepper button').first()).toHaveAttribute('aria-label', `Decrease ${hostile}`);
  expect(await page.locator('ss-stepper').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

test('limit reason: with no hint, a visible reason from the copy table describes the unavailable button', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const down = page.getByRole('button', { name: 'Decrease Guests', exact: true });
  const up = page.getByRole('button', { name: 'Increase Guests', exact: true });
  const guests = page.locator('ss-stepper').nth(1);
  const reasons = guests.locator('.ss-limit:not([hidden])');
  await expect(down).toHaveAttribute('aria-disabled', 'true');
  await expect(down).toHaveAccessibleDescription('This is the lowest value.');
  await expect(reasons).toHaveText(['This is the lowest value.']);
  await expect(up).not.toHaveAttribute('aria-describedby', /.*/);

  await up.click(); // 2: no limit is reached, so no reason is shown
  await expect(reasons).toHaveCount(0);
  await expect(down).not.toHaveAttribute('aria-describedby', /.*/);
  await up.click();
  await up.click(); // 4 = max
  await expect(page.getByRole('spinbutton', { name: 'Guests' })).toHaveValue('4');
  await expect(up).toHaveAccessibleDescription('This is the highest value.');
  await expect(reasons).toHaveText(['This is the highest value.']);
  // It is text, not colour: the reason keeps the hint look and sits below the row, so pressing
  // never moves the buttons.
  const rowBefore = await down.boundingBox();
  await down.click();
  expect(await down.boundingBox()).toEqual(rowBefore);
});

test('a press fires input and change that bubble, and the component adds no live region of its own', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const seen: { type: string; value: string; bubbles: boolean }[] = [];
    const root = document.querySelector('main');
    for (const type of ['input', 'change']) {
      root?.addEventListener(type, (e) => {
        seen.push({ type, value: (e.target as HTMLInputElement).value, bubbles: e.bubbles });
      });
    }
    (document.querySelectorAll('ss-stepper')[1]?.querySelectorAll('button')[1] as HTMLButtonElement).click();
    const live = document.querySelector('ss-stepper [aria-live], ss-stepper [role="status"], ss-stepper [role="alert"]');
    return { seen, live: live !== null };
  });
  // The engine reads the new value to ss-status from this event (accessibility.md §4: two live regions).
  expect(result.seen).toEqual([
    { type: 'input', value: '2', bubbles: true },
    { type: 'change', value: '2', bubbles: true },
  ]);
  expect(result.live).toBe(false);
});

test('value is a property: not written to an attribute, limits follow it, also before connecting (D-56)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    type Host = HTMLElement & { value: string };
    const host = document.querySelector('ss-stepper') as Host;
    host.value = '6';
    const early = document.createElement('ss-stepper') as Host;
    early.setAttribute('label', 'Early');
    early.setAttribute('max', '9');
    early.value = '7';
    const before = early.value;
    document.querySelector('main')?.append(early);
    return {
      value: host.value,
      hostAttr: host.hasAttribute('value'),
      inputAttr: host.querySelector('input')?.hasAttribute('value'),
      before,
      after: early.value,
      earlyAttr: early.hasAttribute('value'),
    };
  });
  expect(result).toEqual({
    value: '6',
    hostAttr: true, // the fixture passed value="2" as its default; the setter must not touch it
    inputAttr: false,
    before: '7',
    after: '7',
    earlyAttr: false,
  });
  expect(await page.locator('ss-stepper').first().getAttribute('value')).toBe('2');
  await expect(page.getByRole('button', { name: 'Increase Number of nights', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  ); // 6 = max, set by the property
});

test('language switch: button words, labels, reasons and optional word follow one copy table (D-54)', async ({
  page,
}, testInfo) => {
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await setCopy(page, HI_COPY);
  const guests = page.locator('ss-stepper').nth(1);
  await expect(guests.locator('label')).toHaveText('Guests (वैकल्पिक)');
  await expect(guests.locator('button')).toHaveText(['घटाएँ', 'बढ़ाएँ']);
  await expect(guests.locator('button').first()).toHaveAttribute('aria-label', 'घटाएँ Guests');
  await expect(guests.locator('.ss-limit:not([hidden])')).toHaveText('यह सबसे कम मान है।');
  // A language that puts the field name first needs no code change, only its own copy text.
  await setCopy(page, { ...HI_COPY, 'field.stepper.decrease.label': { text: '⟦P1⟧ घटाएँ', params: ['label'] } });
  const [visible, name] = await guests
    .locator('button')
    .first()
    .evaluate((el) => [el.textContent ?? '', el.getAttribute('aria-label') ?? '']);
  expect(name).toBe('Guests घटाएँ');
  expect(name.includes(visible)).toBe(true); // SC 2.5.3: the visible word is inside the name
});
