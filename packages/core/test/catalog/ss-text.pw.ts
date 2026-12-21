/**
 * ss-text component tests. Contract: docs/accessibility.md §5.6 (+ §8A). Run: see playwright.config.ts.
 * Oracles: docs/config-and-thresholds.md §5 (sizes, ring), docs/accessibility.md §4 (errors).
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';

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
  {
    tag: 'ss-text',
    attrs: { label: 'Phone number', name: 'phone', type: 'tel', autocomplete: 'tel', required: '', error: ERROR },
  },
  { tag: 'ss-text', attrs: { label: 'Access needs', name: 'notes', multiline: '', rows: '3' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: role, name, description and state', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Your details" [level=1]
    - paragraph: As on your ID.
    - textbox "Full name (optional)"
    - textbox "Email address"
    - paragraph: "Error: ${ERROR}"
    - textbox "Phone number"
    - textbox "Access needs (optional)"
  `);
  const name = page.getByRole('textbox', { name: 'Full name' });
  await expect(name).toHaveAccessibleDescription('As on your ID.');
  await expect(name).toHaveAttribute('autocomplete', 'name');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveAttribute('type', 'email');
  const phone = page.getByRole('textbox', { name: 'Phone number' });
  await expect(phone).toHaveAttribute('aria-invalid', 'true');
  await expect(phone).toHaveAccessibleDescription(`Error: ${ERROR}`);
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
  await expect(error).toHaveText(`Error: ${ERROR}`);
  await expect(error.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(await error.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('700');
  // The describing nodes are the hint and error elements of the same field, in that order.
  expect(await phone.getAttribute('aria-describedby')).toBe(await error.getAttribute('id'));
  // The "Error:" word is for assistive technology only; what sighted people see is icon + message.
  const prefix = await error.locator('.ss-sr-only').evaluate((el) => {
    const style = getComputedStyle(el);
    return { text: el.textContent, position: style.position, clip: style.clipPath };
  });
  expect(prefix).toEqual({ text: 'Error: ', position: 'absolute', clip: 'inset(50%)' });

  // Typing and focus survive an attribute change; hint and error accumulate in aria-describedby.
  await name.focus();
  await page.keyboard.type('Asha');
  await host.evaluate((el) => el.setAttribute('error', 'Enter your full name.'));
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Asha');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('As on your ID. Error: Enter your full name.');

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
  expect(result).toEqual({ value: 'Priya', label: 'Name on booking (optional)' });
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
  await expect(page.locator('ss-text label')).toHaveText(`${hostile} (optional)`);
  await expect(page.locator('ss-text .ss-hint')).toHaveText(hostile);
  await expect(page.locator('ss-text .ss-error')).toHaveText(`Error: ${hostile}`);
  await expect(page.locator('ss-text input')).toHaveValue(hostile);
  expect(await page.locator('ss-text').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

test('required: the native attribute, no aria-required; "(optional)" is visible text on the others (D-51, SC 3.3.2)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const read = (): Promise<{ label: string | null; required: boolean; ariaRequired: string | null }[]> =>
    page.locator('ss-text').evaluateAll((hosts) =>
      hosts.map((host) => {
        const control = host.querySelector('input, textarea') as HTMLInputElement;
        return {
          label: host.querySelector('label')?.textContent ?? null,
          required: control.required,
          ariaRequired: control.getAttribute('aria-required'),
        };
      }),
    );
  expect(await read()).toEqual([
    { label: 'Full name (optional)', required: false, ariaRequired: null },
    { label: 'Email address', required: true, ariaRequired: null },
    { label: 'Phone number', required: true, ariaRequired: null },
    { label: 'Access needs (optional)', required: false, ariaRequired: null },
  ]);
  // The attribute is the single switch: removing it marks the field optional in words as well.
  await page.locator('ss-text').nth(1).evaluate((el) => el.removeAttribute('required'));
  await page.locator('ss-text').first().evaluate((el) => el.setAttribute('required', ''));
  const after = await read();
  expect(after[0]).toEqual({ label: 'Full name', required: true, ariaRequired: null });
  expect(after[1]).toEqual({ label: 'Email address (optional)', required: false, ariaRequired: null });
});

test('required: the DOM carries [required] and no aria-invalid before any interaction (DOM state only)', async ({
  page,
}, testInfo) => {
  // This guards OUR markup. Playwright's ariaSnapshot() marks [invalid] only from the DOM
  // aria-invalid attribute, so it does not show what Firefox or WebKit expose natively for an
  // untouched required field. That stays open as the VERIFY IN BROWSER marker in ss-text.ts.
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const snapshot = await page.getByRole('textbox', { name: 'Email address' }).ariaSnapshot();
  expect(snapshot).toContain('[required]');
  expect(snapshot).not.toContain('[invalid]');
});

test('value is a property: never written to an attribute or the markup, also before connecting (D-56, R6)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const result = await page.evaluate(() => {
    type Host = HTMLElement & { value: string };
    const host = document.querySelector('ss-text') as Host;
    host.value = 'Asha 98765';
    const early = document.createElement('ss-text') as Host;
    early.setAttribute('label', 'Early');
    early.value = 'early 4321';
    const before = early.value;
    document.querySelector('main')?.append(early);
    return {
      value: host.value,
      hostAttr: host.hasAttribute('value'),
      hostHtml: host.outerHTML.includes('98765'),
      before,
      after: early.value,
      shown: (early.querySelector('input') as HTMLInputElement).value,
      earlyAttr: early.hasAttribute('value'),
      earlyHtml: early.outerHTML.includes('4321'),
    };
  });
  expect(result).toEqual({
    value: 'Asha 98765',
    hostAttr: false,
    hostHtml: false,
    before: 'early 4321',
    after: 'early 4321',
    shown: 'early 4321',
    earlyAttr: false,
    earlyHtml: false,
  });
  // The caller's own `value` attribute still works as a default, and changing it updates the control.
  const viaAttribute = await page.evaluate(() => {
    const host = document.querySelectorAll('ss-text')[1] as HTMLElement & { value: string };
    host.setAttribute('value', 'a@b.example');
    return { value: host.value, shown: (host.querySelector('input') as HTMLInputElement).value };
  });
  expect(viaAttribute).toEqual({ value: 'a@b.example', shown: 'a@b.example' });
});

test('language switch: the optional word and the error word follow the copy table (D-54)', async ({
  page,
}, testInfo) => {
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const name = page.getByRole('textbox', { name: 'Full name' });
  await name.fill('Asha');
  await setCopy(page, HI_COPY);
  await expect(page.locator('ss-text label').first()).toHaveText('Full name (वैकल्पिक)');
  await expect(page.locator('ss-text .ss-error:not([hidden])')).toHaveText(`त्रुटि: ${ERROR}`);
  await expect(name).toHaveValue('Asha'); // typing survives the redraw
  await setCopy(page, { meta: { locale: 'en-IN', version: 1 }, 'field.optional': { text: '(optional)' } });
  await expect(page.locator('ss-text label').first()).toHaveText('Full name (optional)');
});
