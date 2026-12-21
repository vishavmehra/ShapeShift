/**
 * ss-mode-switch component tests. Shell chrome, not a ScreenPlan node: the visitor picks lean,
 * large-simple or one-step (shell/modes.ts). Contract: docs/accessibility.md §4 and §5.3 (a native
 * fieldset with a legend around native radios), content.md §9C (names and one-line descriptions).
 * Run: see playwright.config.ts.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import { axeMatrix, EXPECTED, MODES, openFixture, reflowMatrix } from './harness';

const LEGEND = 'How this page looks';
const NAMES = ['Standard', 'Large and simple', 'One step at a time'] as const;
const HINTS = [
  'Everything on one page with clear headings.',
  'Big buttons, few at a time, plain words.',
  'One question per screen with a quick check before booking.',
] as const;
const IDS = ['lean', 'large-simple', 'one-step'] as const;

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
  { tag: 'ss-mode-switch', attrs: { value: 'large-simple' } },
  { tag: 'ss-button', attrs: { label: 'Done' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

const radio = (page: Page, index: number): Locator =>
  page.getByRole('radio', { name: NAMES[index] ?? '', exact: true });

test('accessibility tree: a group named by its legend, three radios named by their words', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-mode-switch')).toMatchAriaSnapshot(`
    - group "${LEGEND}":
      - radio "${NAMES[0]}"
      - radio "${NAMES[1]}" [checked]
      - radio "${NAMES[2]}"
  `);
  // The hint describes the radio; it is not part of its name (the name is what a voice user says).
  for (const [index, hint] of HINTS.entries()) {
    await expect(radio(page, index)).toHaveAccessibleDescription(hint);
  }
});

test('markup: native fieldset, legend, labelled radios sharing one name, no ARIA on them', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const info = await page.locator('ss-mode-switch').evaluate((host) => {
    const inputs = [...host.querySelectorAll('input')];
    return {
      fieldsets: host.querySelectorAll('fieldset').length,
      legend: host.querySelector('fieldset > legend')?.textContent ?? null,
      types: inputs.map((i) => i.type),
      values: inputs.map((i) => i.value),
      oneName: new Set(inputs.map((i) => i.name)).size === 1 && inputs.every((i) => i.name !== ''),
      labelled: inputs.every((i) => i.labels?.length === 1),
      roles: inputs.map((i) => i.getAttribute('role')),
      ariaOnInputs: inputs.flatMap((i) => i.getAttributeNames().filter((n) => n.startsWith('aria-') && n !== 'aria-describedby')),
      groupRole: host.querySelector('fieldset')?.getAttribute('role') ?? null,
      checked: inputs.filter((i) => i.checked).map((i) => i.value),
      live: host.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length,
    };
  });
  expect(info).toEqual({
    fieldsets: 1,
    legend: LEGEND,
    types: ['radio', 'radio', 'radio'],
    values: [...IDS],
    oneName: true,
    labelled: true,
    roles: [null, null, null],
    ariaOnInputs: [],
    groupRole: null,
    checked: ['large-simple'],
    live: 0,
  });
});

test('value: attribute and property select a radio, silently; a wrong value selects none', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssFixture.listen('ss-mode-change'));
  const result = await page.evaluate(() => {
    const host = document.querySelector('ss-mode-switch');
    if (host === null) throw new Error('no ss-mode-switch');
    const checked = (): string[] =>
      [...host.querySelectorAll('input')].filter((i) => i.checked).map((i) => i.value);
    const out: Record<string, unknown> = { start: [host.value, ...checked()] };
    host.value = 'one-step';
    out['property'] = [host.value, ...checked()];
    host.setAttribute('value', 'lean');
    out['attribute'] = [host.value, ...checked()];
    host.value = 'nonsense';
    out['wrong'] = [host.value, ...checked()];
    out['attrKept'] = host.getAttribute('value');
    return out;
  });
  expect(result).toEqual({
    start: ['large-simple', 'large-simple'],
    property: ['one-step', 'one-step'],
    attribute: ['lean', 'lean'],
    wrong: [''],
    attrKept: 'lean', // a property never rewrites the caller's attribute (D-56)
  });
  // Setting it from code is not a person's choice: no event.
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual([]);
});

test('value set before the element is connected is checked when it arrives', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [SPECS[0] as FixtureSpec] });
  const checked = await page.evaluate(() => {
    const host = document.createElement('ss-mode-switch');
    host.value = 'one-step';
    document.querySelector('main')?.append(host);
    return [...host.querySelectorAll('input')].filter((i) => i.checked).map((i) => i.value);
  });
  expect(checked).toEqual(['one-step']);
});

test('choosing emits exactly one ss-mode-change with the mode, and no native change or input', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    for (const type of ['ss-mode-change', 'change', 'input']) window.ssFixture.listen(type);
  });
  await radio(page, 2).check();
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual(['ss-mode-change:{"mode":"one-step"}']);
  // Choosing the one that is already chosen is not a change.
  await radio(page, 2).check();
  expect(await page.evaluate(() => window.ssFixture.events)).toHaveLength(1);
  await expect(radio(page, 2)).toBeChecked();
  expect(await page.locator('ss-mode-switch').evaluate((el) => (el as HTMLElement & { value: string }).value)).toBe('one-step');
});

test('the whole row is the target: pressing its hint chooses it', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssFixture.listen('ss-mode-change'));
  await page.getByText(HINTS[0], { exact: true }).click();
  await expect(radio(page, 0)).toBeChecked();
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual(['ss-mode-change:{"mode":"lean"}']);
});

for (const mode of MODES) {
  test(`keyboard: one tab stop, arrows move and choose, Tab leaves (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    await page.evaluate(() => window.ssFixture.listen('ss-mode-change'));
    const done = page.getByRole('button', { name: 'Done', exact: true });

    await page.keyboard.press('Tab');
    await expect(radio(page, 1)).toBeFocused(); // the checked radio is the group's tab stop
    await expect(radio(page, 1)).toBeChecked();

    const ring = await readRowRing(radio(page, 1));
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${EXPECTED[mode].ring}px`);
    expect(ring.color).toBe(ring.expected);

    await page.keyboard.press('ArrowDown');
    await expect(radio(page, 2)).toBeFocused();
    await expect(radio(page, 2)).toBeChecked();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(radio(page, 0)).toBeChecked();

    await page.keyboard.press('Tab');
    await expect(done).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(radio(page, 0)).toBeFocused();

    expect(await page.evaluate(() => window.ssFixture.events)).toEqual([
      'ss-mode-change:{"mode":"one-step"}',
      'ss-mode-change:{"mode":"large-simple"}',
      'ss-mode-change:{"mode":"lean"}',
    ]);
  });

  test(`size and spacing: rows at least --ss-target high, --ss-gap apart (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const boxes = await page.locator('ss-mode-switch .ss-mode-option').evaluateAll((rows) =>
      rows.map((row) => {
        const r = row.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      }),
    );
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    for (let i = 1; i < boxes.length; i += 1) {
      expect(Math.round((boxes[i]?.top ?? 0) - (boxes[i - 1]?.bottom ?? 0))).toBe(EXPECTED[mode].gap);
    }
  });
}

test('chosen is not colour alone: a frame three times as thick, no layout shift', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const read = (): Promise<{ widths: number[]; heights: number[]; base: number }> =>
    page.locator('ss-mode-switch').evaluate((host) => {
      const rows = [...host.querySelectorAll('.ss-mode-option')];
      return {
        widths: rows.map((r) => parseFloat(getComputedStyle(r).borderTopWidth)),
        heights: rows.map((r) => r.getBoundingClientRect().height),
        base: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ss-border-width')),
      };
    });
  const before = await read();
  expect(before.widths).toEqual([before.base, before.base * 3, before.base]); // the chosen one is thicker
  await radio(page, 0).check();
  const after = await read();
  expect(after.widths).toEqual([after.base * 3, after.base, after.base]);
  // The same three rows, the same heights: only the frame moved.
  expect(after.heights.map(Math.round)).toEqual(before.heights.map(Math.round));
});

test('the radio ring is drawn from the tokens (twice the border) so it passes 3:1', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const ring = await radio(page, 0).evaluate((input) => {
    const cs = getComputedStyle(input);
    return {
      width: parseFloat(cs.borderTopWidth),
      color: cs.borderTopColor,
      expected: (() => {
        const probe = document.createElement('span');
        probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--ss-border').trim();
        document.body.append(probe);
        const rgb = getComputedStyle(probe).color;
        probe.remove();
        return rgb;
      })(),
      size: input.getBoundingClientRect().width,
      text: parseFloat(getComputedStyle(input).fontSize),
      base: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ss-border-width')),
    };
  });
  expect(ring.width).toBe(ring.base * 2);
  expect(ring.color).toBe(ring.expected);
  expect(ring.size).toBeCloseTo(ring.text * 1.5, 0); // scales with the mode's text size
});

test('forced colours: rows keep a border and the chosen one a thicker one', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  const rows = await page.locator('ss-mode-switch .ss-mode-option').evaluateAll((els) =>
    els.map((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.borderTopStyle, width: parseFloat(cs.borderTopWidth) };
    }),
  );
  for (const row of rows) {
    expect(row.style).not.toBe('none');
    expect(row.width).toBeGreaterThanOrEqual(1);
  }
  expect(rows[1]?.width ?? 0).toBeGreaterThan(rows[0]?.width ?? Number.POSITIVE_INFINITY);
});

test('high-contrast theme: 2 px borders, the chosen one 6 px', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'high-contrast', specs: SPECS });
  const widths = await page
    .locator('ss-mode-switch .ss-mode-option')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth));
  expect(widths).toEqual(['2px', '6px', '2px']);
});

test('reduced motion: nothing transitions or animates', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const motion = await page.locator('ss-mode-switch *').evaluateAll((els) =>
    els.map((el) => {
      const cs = getComputedStyle(el);
      return `${cs.transitionDuration}/${cs.animationName}`;
    }),
  );
  expect(new Set(motion)).toEqual(new Set(['0s/none']));
});

test('host focus() lands on the chosen radio, or the first when none is chosen', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => document.querySelector('ss-mode-switch')?.focus());
  await expect(radio(page, 1)).toBeFocused();
  await page.evaluate(() => {
    const host = document.querySelector('ss-mode-switch');
    if (host === null) throw new Error('no ss-mode-switch');
    host.value = '';
    host.focus();
  });
  await expect(radio(page, 0)).toBeFocused();
});

test('language switch: legend, names and hints follow the copy table, the choice stays (D-54)', async ({
  page,
}, testInfo) => {
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await radio(page, 1).focus();
  await setCopy(page, {
    ...HI_COPY,
    'mode.legend': { text: 'यह पेज कैसा दिखे' },
    'mode.lean.name': { text: 'सामान्य' },
    'mode.lean.hint': { text: 'एक पेज पर सब कुछ।' },
    'mode.large_simple.name': { text: 'बड़ा और सरल' },
    'mode.large_simple.hint': { text: 'बड़े बटन, एक बार में कम।' },
    'mode.one_step.name': { text: 'एक-एक कदम' },
    'mode.one_step.hint': { text: 'हर स्क्रीन पर एक सवाल।' },
  });
  await expect(page.getByRole('group', { name: 'यह पेज कैसा दिखे' })).toBeVisible();
  const hindi = page.getByRole('radio', { name: 'बड़ा और सरल', exact: true });
  await expect(hindi).toBeChecked();
  await expect(hindi).toBeFocused(); // the redraw is in place: focus and the choice are kept
  await expect(hindi).toHaveAccessibleDescription('बड़े बटन, एक बार में कम।');
  await setCopy(page, { meta: { locale: 'en-IN', version: 1 } });
  // A table without the keys shows the keys: loud, never silent (catalog-copy.ts).
  await expect(page.getByRole('radio', { name: 'mode.large_simple.name', exact: true })).toBeChecked();
});

test('text is inert: markup in copy is shown as text, never parsed (R4)', async ({ page }, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await setCopy(page, {
    meta: { locale: 'en-IN', version: 1 },
    'mode.legend': { text: hostile },
    'mode.lean.name': { text: hostile },
    'mode.lean.hint': { text: hostile },
    'mode.large_simple.name': { text: 'B' },
    'mode.large_simple.hint': { text: 'b' },
    'mode.one_step.name': { text: 'C' },
    'mode.one_step.hint': { text: 'c' },
  });
  await expect(page.locator('ss-mode-switch legend')).toHaveText(hostile);
  await expect(page.locator('ss-mode-switch .ss-mode-hint').first()).toHaveText(hostile);
  expect(await page.locator('ss-mode-switch').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

/** Outline of the row that carries the focus ring (the label's row), against the focus colour. */
async function readRowRing(input: Locator): Promise<{ style: string; width: string; color: string; expected: string }> {
  return input.evaluate((el) => {
    const row = el.closest('.ss-mode-option');
    if (row === null) throw new Error('no row');
    const cs = getComputedStyle(row);
    const probe = document.createElement('span');
    probe.style.color = cs.getPropertyValue('--ss-focus-color').trim();
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, expected };
  });
}
