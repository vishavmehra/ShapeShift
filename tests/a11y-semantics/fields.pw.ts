/**
 * Field semantics a script can decide, in three engines (docs/testing.md §8.5 items 2, 3, 4; T-484, T-485, T-486, T-493).
 * Playwright computes the role, name, description and state itself (same code in every engine), so these prove the markup
 * says the right thing; whether VoiceOver, NVDA or TalkBack read it that way is still VERIFY IN SCREEN READER.
 *   #2 T-484  aria-describedby reaches the hint and the error together, aria-invalid goes with the error and leaves with it
 *   #3 T-485  a radio group is a radiogroup with the legend as its name, required and invalid on the group, not on each radio
 *   #4 T-486  the "Error:" prefix is in the description and not on the screen
 *   T-493    required is the native state (:required, validity, the snapshot's [required]); Chromium's own tree agrees
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { openFixture } from '../../packages/core/test/catalog/harness';
import type { Mode } from '../../packages/core/test/catalog/harness';

const OPTIONS = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }];
const FIELDS: Record<string, FixtureSpec> = {
  text: { tag: 'ss-text', attrs: { label: 'Your name', name: 'n', hint: 'As on your ID', required: '' } },
  stepper: { tag: 'ss-stepper', attrs: { label: 'Nights', name: 'nn', value: '2', min: '1', max: '9', hint: 'From 1 to 9', required: '' } },
  date: { tag: 'ss-date', attrs: { label: 'Arrival', name: 'd', hint: 'For example, 14 March', required: '' } },
  radios: { tag: 'ss-choice-list', attrs: { legend: 'Room', name: 'r', hint: 'Pick one', required: '' }, props: { items: OPTIONS } },
};
/** The control a screen reader lands on, and the node that carries aria-describedby, per kind. */
const CONTROL: Record<string, string> = { text: 'input', stepper: 'input', date: 'fieldset', radios: 'fieldset' };
const withError = (spec: FixtureSpec, error: string): FixtureSpec => ({ ...spec, attrs: { ...spec.attrs, error } });
const ERROR = 'Enter something';
const MODES: readonly Mode[] = ['lean', 'large-simple'];

const mount = (page: Page, testInfo: Parameters<typeof openFixture>[1], spec: FixtureSpec, mode: Mode = 'lean'): Promise<void> =>
  openFixture(page, testInfo, { mode, theme: 'light', specs: [spec] });
const described = (page: Page, kind: string): Locator => page.locator(`ss-${spec(kind).tag.slice(3)} ${CONTROL[kind] ?? 'input'}`).first();
const spec = (kind: string): FixtureSpec => FIELDS[kind] ?? FIELDS['text']!;

for (const kind of Object.keys(FIELDS)) {
  test(`T-484 ${kind}: the description is the hint then the error, and aria-invalid goes with the error`, async ({ page }, testInfo) => {
    await mount(page, testInfo, withError(spec(kind), ERROR));
    const node = described(page, kind);
    await expect(node).toHaveAccessibleDescription(`${spec(kind).attrs?.['hint'] ?? ''} Error: ${ERROR}`);
    const ids = (await node.getAttribute('aria-describedby'))?.split(' ') ?? [];
    expect(ids, 'a hint and an error').toHaveLength(2);
    for (const id of ids) await expect(page.locator(`[id="${id}"]`), `${id} is on the page and shown`).toBeVisible();
    // invalid sits on the node the kind allows: the control, or on each select (a fieldset may not carry it); the radiogroup carries it itself
    const invalid = kind === 'date' ? page.locator('ss-date select') : node;
    for (const el of await invalid.all()) await expect(el).toHaveAttribute('aria-invalid', 'true');

    await page.locator(`ss-${spec(kind).tag.slice(3)}`).evaluate((el) => el.removeAttribute('error'));
    await expect(node).toHaveAccessibleDescription(spec(kind).attrs?.['hint'] ?? '');
    expect(await node.getAttribute('aria-describedby')?.then((v) => (v ?? '').split(' ').length)).toBe(1);
    for (const el of await invalid.all()) await expect(el).not.toHaveAttribute('aria-invalid', /.*/);
  });
}

test('T-484 the snapshot shows [invalid] with the error and not without it', async ({ page }, testInfo) => {
  await mount(page, testInfo, withError(FIELDS['text']!, ERROR));
  await expect(page.locator('ss-text')).toMatchAriaSnapshot('- textbox "Your name" [invalid] [required]');
  await page.locator('ss-text').evaluate((el) => el.removeAttribute('error'));
  await expect(page.locator('ss-text')).toMatchAriaSnapshot('- textbox "Your name" [required]');
});

test('T-485 a required radio group with an error: radiogroup named by its legend, required and invalid on the group only', async ({ page }, testInfo) => {
  await mount(page, testInfo, withError(FIELDS['radios']!, 'Choose a room'));
  const group = page.getByRole('radiogroup', { name: 'Room' });
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute('aria-required', 'true');
  await expect(group).toHaveAttribute('aria-invalid', 'true');
  await expect(group).toHaveAccessibleDescription('Pick one Error: Choose a room');
  await expect(group).toMatchAriaSnapshot(`- radiogroup "Room" [invalid] [required]`);
  const radios = page.getByRole('radio');
  expect(await radios.count()).toBe(2);
  for (const radio of await radios.all()) {
    // required once on the group, never once per option; invalid is not allowed on a native radio
    await expect(radio).not.toHaveAttribute('required', /.*/);
    await expect(radio).not.toHaveAttribute('aria-required', /.*/);
    await expect(radio).not.toHaveAttribute('aria-invalid', /.*/);
  }
  await expect(page.getByRole('radio', { name: 'Alpha' })).toHaveCount(1);
  await expect(page.getByRole('radio', { name: 'Beta' })).toHaveCount(1);
});

test('T-485 not required and no error: still a radiogroup, its legend says "(optional)", nothing is required or invalid', async ({ page }, testInfo) => {
  const attrs = Object.fromEntries(Object.entries(FIELDS['radios']!.attrs ?? {}).filter(([name]) => name !== 'required'));
  await mount(page, testInfo, { ...FIELDS['radios']!, attrs });
  const group = page.getByRole('radiogroup', { name: 'Room (optional)' });
  await expect(group).toHaveCount(1);
  await expect(group).not.toHaveAttribute('aria-required', /.*/);
  await expect(group).not.toHaveAttribute('aria-invalid', /.*/);
});

test('T-485 immediate mode is a plain group of buttons: no radiogroup, no required, no invalid, no "(optional)"', async ({ page }, testInfo) => {
  await mount(page, testInfo, { tag: 'ss-choice-list', attrs: { legend: 'Quick pick', name: 'q', mode: 'immediate', error: 'Pick one' }, props: { items: OPTIONS } });
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  const group = page.getByRole('group', { name: 'Quick pick' });
  await expect(group).toHaveCount(1);
  await expect(group).not.toHaveAttribute('aria-required', /.*/);
  await expect(group).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(page.getByRole('button')).toHaveCount(2);
});

for (const mode of MODES) {
  for (const kind of Object.keys(FIELDS)) {
    test(`T-486 ${kind} (${mode}): "Error:" is in the description, drawn nowhere, and not hidden from the tree`, async ({ page }, testInfo) => {
      await mount(page, testInfo, withError(spec(kind), ERROR), mode);
      const prefix = page.locator('.ss-error .ss-sr-only');
      await expect(prefix).toHaveCount(1);
      await expect(prefix).toHaveText('Error:');
      const facts = await prefix.evaluate((el) => {
        const cs = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const hiddenByAncestor = !!el.closest('[hidden], [aria-hidden="true"], [inert]');
        return { display: cs.display, visibility: cs.visibility, hiddenByAncestor, position: cs.position, clip: cs.clip, clipPath: cs.clipPath, painted: box.width > 0 && cs.clipPath === 'none' };
      });
      // visually hidden by clipping (nothing is painted) yet still rendered: not display:none, not visibility:hidden, not aria-hidden
      expect(facts).toMatchObject({ hiddenByAncestor: false, visibility: 'visible', position: 'absolute' });
      expect(facts.display).not.toBe('none');
      expect(facts.painted, 'clip-path leaves nothing to paint').toBe(false);
      expect(facts.clipPath).toBe('inset(50%)');
      expect(facts.clip.replaceAll(' ', '')).toBe('rect(0px,0px,0px,0px)');
      await expect(described(page, kind)).toHaveAccessibleDescription(new RegExp(`Error: ${ERROR}$`));
      // what is painted is the message beside its icon: the clipped word is the only other text in the note
      const shown = await page.locator('.ss-error').evaluate((el) => [...(el.querySelector('span') as HTMLElement).childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains('ss-sr-only'))).map((n) => n.textContent).join(''));
      expect(shown.trim()).toBe(ERROR);
    });
  }
}

test('T-493 required is the native state on every control: :required, validity, the snapshot, and no aria-required beside it', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'lean', theme: 'light',
    specs: [FIELDS['text']!, FIELDS['stepper']!, { ...FIELDS['date']!, attrs: { ...FIELDS['date']!.attrs, hint: '' } }, { tag: 'ss-text', attrs: { label: 'Notes', name: 'x' } }],
  });
  const state = await page.evaluate(() => {
    const read = (el: HTMLInputElement | HTMLSelectElement) => ({
      required: el.required, matches: el.matches(':required'), missing: el.validity.valueMissing, ariaRequired: el.getAttribute('aria-required'),
    });
    return {
      text: read(document.querySelector('ss-text input[name="n"]') as HTMLInputElement),
      stepper: read(document.querySelector('ss-stepper input') as HTMLInputElement),
      selects: [...document.querySelectorAll<HTMLSelectElement>('ss-date select')].map(read),
      optional: read(document.querySelector('ss-text input[name="x"]') as HTMLInputElement),
    };
  });
  expect(state.text).toEqual({ required: true, matches: true, missing: true, ariaRequired: null });
  expect(state.stepper).toMatchObject({ required: true, matches: true, ariaRequired: null }); // it has a value, so it is not missing
  expect(state.selects).toHaveLength(3);
  for (const s of state.selects) expect(s).toMatchObject({ required: true, matches: true, ariaRequired: null });
  expect(state.optional).toEqual({ required: false, matches: false, missing: false, ariaRequired: null });
  await expect(page.getByRole('textbox', { name: 'Your name' })).toMatchAriaSnapshot('- textbox "Your name" [required]');
  await expect(page.getByRole('textbox', { name: 'Notes (optional)' })).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Notes (optional)' })).not.toHaveAttribute('required', /.*/);
});

test('T-493 Chromium: the browser\'s own accessibility tree lists the field as required (the other engines expose no tree to a script)', async ({ page, browserName }, testInfo) => {
  await mount(page, testInfo, FIELDS['text']!);
  if (browserName !== 'chromium') {
    // Firefox and WebKit give Playwright no accessibility tree. The native state is proven above; the engines' own exposure is VERIFY IN SAFARI / FIREFOX.
    await expect(page.getByRole('textbox', { name: 'Your name' })).toHaveAttribute('required', '');
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: { role?: { value: string }; name?: { value: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  const box = nodes.find((n) => n.role?.value === 'textbox' && n.name?.value === 'Your name');
  expect(box, 'the textbox is in Chromium\'s tree').toBeDefined();
  expect(box?.properties?.find((p) => p.name === 'required')?.value.value).toBe(true);
});
