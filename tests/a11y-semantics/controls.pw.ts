/**
 * Control semantics a script can decide, in three engines (docs/testing.md §8.5 items 5, 7, 8, 13, 16;
 * T-487, T-488, T-489, T-554, T-555). Playwright computes roles and states from the DOM the same way in every engine; in
 * Chromium the browser's own accessibility tree is read as well (CDP). Firefox and WebKit give a script no tree, so what
 * VoiceOver and NVDA do with `display: contents`, `list-style: none` and `display: flex` stays VERIFY IN SCREEN READER.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { openFixture } from '../../packages/core/test/catalog/harness';
import { chromiumTree } from './support/tree';

const STEPPER: FixtureSpec = { tag: 'ss-stepper', attrs: { label: 'Nights', name: 'n', value: '1', min: '1', max: '3' } };
const OPTIONS = [1, 2, 3].map((n) => ({ value: `o${n}`, label: `Option ${n}` }));
const CARDS: FixtureSpec = {
  tag: 'ss-choice-cards', attrs: { 'heading-level': '2' },
  props: { items: [1, 2, 3].map((n) => ({ value: `r${n}`, title: `Room ${n}`, lines: [`Line ${n}`], button: `Choose room ${n}` })) },
};

/** Counts input and change events that reach the fixture root, so a silent press can be told from a press that changed something. */
const countEvents = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = { input: 0, change: 0 };
    Reflect.set(window, 'seen', seen);
    const root = document.getElementById('ss-fixture-root') as HTMLElement;
    root.addEventListener('input', () => (seen.input += 1), true);
    root.addEventListener('change', () => (seen.change += 1), true);
  });
const seen = (page: Page): Promise<{ input: number; change: number }> => page.evaluate(() => Reflect.get(window, 'seen') as { input: number; change: number });
const value = (page: Page): Promise<string> => page.locator('ss-stepper input').inputValue();

test.describe('T-487 stepper: aria-disabled at a limit, and silent presses', () => {
  test('at the minimum Decrease is aria-disabled, not disabled: still focusable, described by the reason, drawn as disabled in the tree', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [STEPPER] });
    const dec = page.getByRole('button', { name: 'Decrease Nights' });
    await expect(dec).toHaveAttribute('aria-disabled', 'true');
    await expect(dec).not.toHaveAttribute('disabled', /.*/);
    await expect(dec).toHaveAccessibleDescription('This is the lowest value.');
    await expect(dec).toMatchAriaSnapshot('- button "Decrease Nights" [disabled]');
    await dec.focus();
    await expect(dec).toBeFocused();
    await expect(page.getByRole('button', { name: 'Increase Nights' })).not.toHaveAttribute('aria-disabled', /.*/);
  });

  test('pressing it by pointer, Enter and Space changes nothing: no value, no input or change event, focus stays, nothing is announced', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [STEPPER] });
    await countEvents(page);
    const dec = page.getByRole('button', { name: 'Decrease Nights' });
    await dec.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(dec).toBeFocused(); // the keys leave focus where it was (a mouse press may not: Safari does not focus a button it is clicked on)
    const box = (await dec.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await value(page)).toBe('1');
    expect(await seen(page)).toEqual({ input: 0, change: 0 });
    await expect(page.locator('ss-stepper [aria-live], ss-stepper [role="status"], ss-stepper [role="alert"]')).toHaveCount(0);
  });

  test('a press that works fires one input and one change, moves the value, and lifts the limit', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [STEPPER] });
    await countEvents(page);
    await page.getByRole('button', { name: 'Increase Nights' }).click();
    expect(await value(page)).toBe('2');
    expect(await seen(page)).toEqual({ input: 1, change: 1 });
    await expect(page.getByRole('button', { name: 'Decrease Nights' })).not.toHaveAttribute('aria-disabled', /.*/);
    await page.getByRole('button', { name: 'Increase Nights' }).click();
    await expect(page.getByRole('button', { name: 'Increase Nights' })).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByRole('button', { name: 'Increase Nights' })).toHaveAccessibleDescription('This is the highest value.');
    await page.getByRole('button', { name: 'Increase Nights' }).click({ force: true }); // at the maximum: silent
    expect(await value(page)).toBe('3');
    expect(await seen(page)).toEqual({ input: 2, change: 2 });
  });

  test('a disabled ss-button is aria-disabled too: every kind of press is swallowed, focus and the reason stay', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, {
      mode: 'lean', theme: 'light',
      specs: [{ tag: 'p', attrs: { id: 'why' }, text: 'Choose a room first.' }, { tag: 'ss-button', attrs: { label: 'Hold this room', disabled: '', 'described-by': 'why' } }],
    });
    await page.evaluate(() => window.ssFixture.listen('click'));
    const button = page.getByRole('button', { name: 'Hold this room' });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).not.toHaveAttribute('disabled', /.*/);
    await expect(button).toHaveAccessibleDescription('Choose a room first.');
    await expect(button).toMatchAriaSnapshot('- button "Hold this room" [disabled]');
    await button.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(button).toBeFocused();
    const box = (await button.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await page.evaluate(() => window.ssFixture.clicks)).toBe(0);
  });
});

test.describe('T-488 ss-button: the host has no box, the native button is the whole accessibility story', () => {
  const BUTTONS: readonly FixtureSpec[] = [{ tag: 'ss-button', attrs: { label: 'Book Garden room' } }, { tag: 'ss-button', attrs: { label: 'Back' } }];

  test('host display is contents, no role on the host; one native button inside, with a box, the only tab stop', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: BUTTONS });
    const facts = await page.locator('ss-button').first().evaluate((host) => {
      const inner = host.querySelectorAll('button');
      const box = inner[0]?.getBoundingClientRect();
      return {
        display: getComputedStyle(host).display, role: host.getAttribute('role'), tabindex: host.getAttribute('tabindex'),
        buttons: inner.length, type: inner[0]?.type, w: box?.width ?? 0, h: box?.height ?? 0, hostFocusable: host.matches('[tabindex]'),
        innerDisplay: inner[0] ? getComputedStyle(inner[0]).display : '',
      };
    });
    expect(facts).toMatchObject({ display: 'contents', role: null, tabindex: null, buttons: 1, type: 'button', hostFocusable: false });
    expect(facts.innerDisplay).not.toBe('contents'); // the native button keeps its own box, so it keeps its role everywhere
    expect(facts.w).toBeGreaterThan(0);
    expect(facts.h).toBeGreaterThan(0);
    await expect(page.locator('ss-button').first()).toMatchAriaSnapshot('- button "Book Garden room"');
    await expect(page.getByRole('button')).toHaveCount(2);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Book Garden room' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Back' })).toBeFocused(); // one stop per ss-button, not two
  });

  test('Chromium\'s own tree: one button node per ss-button, named by its text, none unnamed', async ({ page, browserName }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: BUTTONS });
    if (browserName !== 'chromium') {
      await expect(page.getByRole('button', { name: 'Book Garden room' })).toBeVisible(); // Firefox and WebKit expose no tree to a script: VERIFY IN SCREEN READER
      return;
    }
    const buttons = (await chromiumTree(page)).filter((n) => n.role === 'button');
    expect(buttons.map((n) => n.name)).toEqual(['Book Garden room', 'Back']);
  });
});

test.describe('T-489 ss-more-details: a summary drawn with display:flex is still a working disclosure', () => {
  const MORE: readonly FixtureSpec[] = [{ tag: 'ss-more-details', attrs: { text: '2 more details', count: '2' }, children: [{ tag: 'p', text: 'Cleaning fee ₹600.' }, { tag: 'p', text: 'Non-refundable.' }] }];

  test('Enter and Space open and close it, the name is exactly the summary text, the chevron adds nothing', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: MORE });
    const summary = page.locator('ss-more-details summary');
    const style = await summary.evaluate((el) => ({ display: getComputedStyle(el).display, listStyle: getComputedStyle(el).listStyleType, before: getComputedStyle(el, '::before').content }));
    expect(style).toEqual({ display: 'flex', listStyle: 'none', before: '""' }); // the case the matrix item is about
    await page.keyboard.press('Tab');
    await expect(summary).toBeFocused();
    const open = (): Promise<boolean> => page.locator('ss-more-details details').evaluate((d) => (d as HTMLDetailsElement).open);
    expect(await open()).toBe(false);
    await page.keyboard.press('Enter');
    expect(await open()).toBe(true);
    await expect(page.getByText('Non-refundable.')).toBeVisible();
    await page.keyboard.press('Space');
    expect(await open()).toBe(false);
    await expect(page.getByText('Non-refundable.')).toBeHidden();
    await expect(summary).toHaveAccessibleName('2 more details');
    await expect(summary).toBeFocused(); // toggling keeps focus on the summary
  });

  test('Chromium\'s own tree: the summary is a disclosure triangle whose expanded state follows the toggle', async ({ page, browserName }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: MORE });
    if (browserName !== 'chromium') {
      await expect(page.locator('ss-more-details summary')).toHaveAccessibleName('2 more details'); // VoiceOver on Safari is VERIFY IN SCREEN READER
      return;
    }
    const state = async (): Promise<unknown> => (await chromiumTree(page)).find((n) => n.name === '2 more details' && n.role === 'DisclosureTriangle')?.props['expanded'];
    expect(await state()).toBe(false);
    await page.locator('ss-more-details summary').click();
    expect(await state()).toBe(true);
  });
});

test.describe('T-554 a list drawn with list-style:none keeps its list role', () => {
  test('ss-choice-cards: ul role=list, n listitems, one button in each, list-style none (the trigger of the Safari bug)', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [CARDS] });
    const ul = page.locator('ss-choice-cards ul');
    await expect(ul).toHaveAttribute('role', 'list');
    expect(await ul.evaluate((el) => getComputedStyle(el).listStyleType)).toBe('none');
    await expect(page.getByRole('list')).toHaveCount(1);
    await expect(page.getByRole('listitem')).toHaveCount(3);
    for (const item of await page.getByRole('listitem').all()) await expect(item.getByRole('button')).toHaveCount(1);
  });

  test('ss-choice-list immediate: the same, with a button per option', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, {
      mode: 'lean', theme: 'light', specs: [{ tag: 'ss-choice-list', attrs: { legend: 'Quick pick', name: 'q', mode: 'immediate' }, props: { items: OPTIONS } }],
    });
    await expect(page.locator('ss-choice-list ul')).toHaveAttribute('role', 'list');
    await expect(page.getByRole('list')).toHaveCount(1);
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('group', { name: 'Quick pick' }).getByRole('list')).toHaveCount(1);
  });

  test('Chromium\'s own tree: a list with three list items', async ({ page, browserName }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [CARDS] });
    if (browserName !== 'chromium') {
      await expect(page.getByRole('list')).toHaveCount(1); // VoiceOver "list, 3 items" in Safari: VERIFY IN SCREEN READER
      return;
    }
    const nodes = await chromiumTree(page);
    expect(nodes.filter((n) => n.role === 'list')).toHaveLength(1);
    expect(nodes.filter((n) => n.role === 'listitem')).toHaveLength(3);
  });
});

test.describe('T-555 the digit jump in a choice group moves focus and never presses', () => {
  const focused = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('li, label')?.textContent?.trim() ?? document.activeElement?.tagName ?? '');

  test('cards: 2 moves focus to the second card\'s button, no choice is made until Enter', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [CARDS] });
    await page.evaluate(() => { window.ssFixture.listen('ss-choose'); window.a11yAttachKeyboard(); });
    await page.getByRole('button', { name: 'Choose room 1' }).focus();
    await page.keyboard.press('2');
    await expect(page.getByRole('button', { name: 'Choose room 2' })).toBeFocused();
    await expect(page.locator(':focus')).toHaveAccessibleName('Choose room 2');
    expect(await page.evaluate(() => window.ssFixture.events)).toEqual([]);
    await page.keyboard.press('3');
    await expect(page.getByRole('button', { name: 'Choose room 3' })).toBeFocused();
    expect(await page.evaluate(() => window.ssFixture.events)).toEqual([]);
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.ssFixture.events)).toEqual(['ss-choose:{"value":"r3"}']);
  });

  test('radios: a digit focuses the radio and checks nothing; arrows still choose', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, {
      mode: 'lean', theme: 'light', specs: [{ tag: 'ss-choice-list', attrs: { legend: 'Floor', name: 'f' }, props: { items: OPTIONS } }],
    });
    await page.evaluate(() => window.a11yAttachKeyboard());
    await page.getByRole('radio', { name: 'Option 1' }).focus();
    await page.keyboard.press('3');
    await expect(page.getByRole('radio', { name: 'Option 3' })).toBeFocused();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('radio', { name: 'Option 2' })).toBeChecked();
  });

  test('a digit with no such option, a digit with Shift, and a digit typed into a text field are all left to the page', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, {
      mode: 'lean', theme: 'light',
      specs: [{ tag: 'ss-text', attrs: { label: 'Notes', name: 'x', required: '' } }, CARDS],
    });
    await page.evaluate(() => window.a11yAttachKeyboard());
    await page.getByRole('textbox', { name: 'Notes' }).focus();
    await page.keyboard.press('2');
    await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveValue('2'); // typed, and focus stayed
    await expect(page.getByRole('textbox', { name: 'Notes' })).toBeFocused();
    await page.getByRole('button', { name: 'Choose room 1' }).focus();
    await page.keyboard.press('9'); // only three cards
    await expect(page.getByRole('button', { name: 'Choose room 1' })).toBeFocused();
    await page.keyboard.press('Shift+2');
    await expect(page.getByRole('button', { name: 'Choose room 1' })).toBeFocused();
    expect(await focused(page)).toContain('Room 1');
  });
});
