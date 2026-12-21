/**
 * ss-text component tests. Contract: docs/accessibility.md §5.6 (+ §8A). Run: see playwright.config.ts.
 * Oracles: docs/config-and-thresholds.md §5 (sizes, ring), docs/accessibility.md §4 (errors).
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { EXPECTED, MODES, openFixture, readFocusRing } from './harness';
import { fieldsAxeMatrix, fieldsReflowMatrix, useFieldComponents } from './ss-fields-shim';

useFieldComponents();

const ERROR = 'Enter a phone number with at least 10 digits.';
const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } },
  {
    tag: 'ss-text',
    attrs: { label: 'Full name', name: 'guest_name', autocomplete: 'name', hint: 'As on your ID.' },
  },
  {
    tag: 'ss-text',
    attrs: { label: 'Email address', name: 'email', type: 'email', autocomplete: 'email', required: '' },
  },
  { tag: 'ss-text', attrs: { label: 'Phone number', name: 'phone', type: 'tel', autocomplete: 'tel', error: ERROR } },
  { tag: 'ss-text', attrs: { label: 'Access needs', name: 'notes', multiline: '', rows: '3' } },
];

fieldsAxeMatrix(SPECS);
fieldsReflowMatrix(SPECS);

test('accessibility tree: role, name, description and state', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your details" [level=1]
    - paragraph: As on your ID.
    - textbox "Full name"
    - textbox "Email address"
    - paragraph: ${ERROR}
    - textbox "Phone number"
    - textbox "Access needs"
  `);
  const name = page.getByRole('textbox', { name: 'Full name' });
  await expect(name).toHaveAccessibleDescription('As on your ID.');
  await expect(name).toHaveAttribute('autocomplete', 'name');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveAttribute('type', 'email');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveAttribute('aria-required', 'true');
  const phone = page.getByRole('textbox', { name: 'Phone number' });
  await expect(phone).toHaveAttribute('aria-invalid', 'true');
  await expect(phone).toHaveAccessibleDescription(ERROR);
});

test('markup: one native control and a real label per field; no placeholder, no aria-label', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const fields = await page.locator('ss-text').evaluateAll((hosts) =>
    hosts.map((host) => {
      const control = host.querySelector('input, textarea');
      const label = host.querySelector('label');
      return {
        controls: host.querySelectorAll('input, textarea').length,
        tag: control?.tagName ?? null,
        labelFor: label?.htmlFor === control?.id && control?.id !== '',
        labelText: (label?.textContent ?? '').length > 0,
        placeholder: control?.getAttribute('placeholder') ?? null,
        ariaLabel: control?.getAttribute('aria-label') ?? null,
        hostRole: host.getAttribute('role'),
        controlId: (host as HTMLElement & { controlId: string }).controlId === control?.id,
      };
    }),
  );
  expect(fields.map((f) => f.tag)).toEqual(['INPUT', 'INPUT', 'INPUT', 'TEXTAREA']);
  for (const f of fields) {
    expect(f).toMatchObject({
      controls: 1,
      labelFor: true,
      labelText: true,
      placeholder: null,
      ariaLabel: null,
      hostRole: null,
      controlId: true,
    });
  }
});

for (const mode of MODES) {
  test(`keyboard: Tab order, typing, events, focus ring, control size (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const name = page.getByRole('textbox', { name: 'Full name' });
    const email = page.getByRole('textbox', { name: 'Email address' });
    const phone = page.getByRole('textbox', { name: 'Phone number' });
    const notes = page.getByRole('textbox', { name: 'Access needs' });
    await page.evaluate(() => {
      (window as unknown as { seen: string[] }).seen = [];
      document.querySelector('main')?.addEventListener('input', (e) => {
        (window as unknown as { seen: string[] }).seen.push((e.target as HTMLInputElement).name);
      });
    });

    await page.keyboard.press('Tab');
    await expect(name).toBeFocused();
    const ring = await readFocusRing(name);
    expect(ring.focusVisible).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expectedColor);

    await page.keyboard.type('Asha Rao');
    await page.keyboard.press('Tab');
    await expect(email).toBeFocused();
    await page.keyboard.type('asha@example.org');
    await page.keyboard.press('Tab');
    await expect(phone).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(notes).toBeFocused();
    await page.keyboard.type('Step-free entrance');
    await page.keyboard.press('Shift+Tab');
    await expect(phone).toBeFocused();

    const state = await page.evaluate(() => {
      const hosts = [...document.querySelectorAll('ss-text')] as (HTMLElement & { value: string })[];
      return {
        values: hosts.map((h) => h.value),
        seen: (window as unknown as { seen: string[] }).seen,
      };
    });
    expect(state.values).toEqual(['Asha Rao', 'asha@example.org', '', 'Step-free entrance']);
    expect(new Set(state.seen)).toEqual(new Set(['guest_name', 'email', 'notes'])); // input bubbled to the page

    // A11Y 5.6 / CT 5: a one-line control is at least --ss-target high.
    const box = await name.boundingBox();
    if (box === null) throw new Error('missing bounding box');
    expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
  });
}

test('error path: icon + words + thicker border, described and invalid; clears cleanly', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const name = page.getByRole('textbox', { name: 'Full name' });
  const phone = page.getByRole('textbox', { name: 'Phone number' });
  const host = page.locator('ss-text').first();

  const border = (loc: typeof name): Promise<string> => loc.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(await border(name)).toBe('1px');
  expect(await border(phone)).toBe('3px'); // 3 x --ss-border-width: not colour alone

  const error = page.locator('ss-text .ss-error:not([hidden])');
  await expect(error).toHaveText(ERROR);
  await expect(error.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(await error.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('700');
  // The describing nodes are the hint and error elements of the same field, in that order.
  expect(await phone.getAttribute('aria-describedby')).toBe(await error.getAttribute('id'));

  // Typing and focus survive an attribute change; hint and error accumulate in aria-describedby.
  await name.focus();
  await page.keyboard.type('Asha');
  await host.evaluate((el) => el.setAttribute('error', 'Enter your full name.'));
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Asha');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('As on your ID. Enter your full name.');

  await host.evaluate((el) => el.removeAttribute('error'));
  await expect(name).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(name).toHaveAccessibleDescription('As on your ID.');
  expect(await border(name)).toBe('1px');

  // flow.md 14: the error summary link focuses the field through the host.
  await page.evaluate(() => (document.querySelectorAll('ss-text')[2] as HTMLElement).focus());
  await expect(phone).toBeFocused();
});

test('forced colours: borders stay and an error stays thicker than normal', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const widths = await page
    .locator('ss-text input, ss-text textarea')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth));
  expect(widths).toEqual(['1px', '1px', '3px', '1px']);
});

test('host API: value get and set, attribute changes update the control', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    const host = document.querySelector('ss-text') as HTMLElement & { value: string };
    host.value = 'Priya';
    host.setAttribute('label', 'Name on booking');
    return { value: host.value, label: host.querySelector('label')?.textContent };
  });
  expect(result).toEqual({ value: 'Priya', label: 'Name on booking' });
  await expect(page.getByRole('textbox', { name: 'Name on booking' })).toHaveValue('Priya');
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
      { tag: 'ss-text', attrs: { label: hostile, hint: hostile, error: hostile, value: hostile } },
    ],
  });
  await expect(page.locator('ss-text label')).toHaveText(hostile);
  await expect(page.locator('ss-text .ss-hint')).toHaveText(hostile);
  await expect(page.locator('ss-text .ss-error')).toHaveText(hostile);
  await expect(page.locator('ss-text input')).toHaveValue(hostile);
  expect(await page.locator('ss-text').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
