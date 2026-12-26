/**
 * ss-dialog-presenter tests. Contract: docs/accessibility.md §5.8 and §8C, flow.md §14,
 * assets.md §4A.7 (confirm) and §4A.8 (consent), technical-doc.md §5.5 I3/I8, api-contracts.md §10E
 * (Esc, close and timeout are a refusal). The dialog is safety-critical: most tests here
 * assert what must NOT happen (accepting without a click, focus landing on "Yes").
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import type { DialogRequest } from '../../src/catalog/ss-dialog-presenter';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing } from './harness';

/** What crosses into the page: everything but `opener`, which is a DOM node and cannot be sent. */
type PlainRequest = Omit<DialogRequest, 'opener'>;

const CONFIRM: PlainRequest = {
  heading: 'Book this room?',
  paragraphs: ['Garden room, 2 nights, ₹9,000. Non-refundable.'],
  lines: [
    { term: 'Room cost', value: '₹8,400', kind: 'price' },
    { term: 'Cleaning fee', value: '₹600', kind: 'price' },
    { term: 'Total', value: '₹9,000', kind: 'total' },
  ],
  declineLabel: 'No, go back',
  acceptLabel: 'Yes, book it',
};

// Longer than CONSENT_VISIBLE_CHARS (140): the whole request text must be shown (presenter.ts).
const REQUEST_TEXT =
  '[preset: large-simple, hi-IN] Show rooms for 2 nights from 14 March for 2 guests, step-free only, ' +
  'with breakfast included and a quiet room away from the lift, and tell me the total price with every fee.';

const CONSENT: PlainRequest = {
  heading: 'Share with Seabreeze Hotel?',
  paragraphs: ['Seabreeze Hotel (hotel.example) will see:'],
  quote: REQUEST_TEXT,
  declineLabel: "Don't allow",
  acceptLabel: 'Allow',
};

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-button', attrs: { label: 'Book Garden room', variant: 'primary' } },
  { tag: 'ss-dialog-presenter' },
];

const DIALOG = 'ss-dialog-presenter > dialog';

/** Opens the dialog and waits until its buttons answer: they ignore presses in the first DIALOG_ARM_MS (NEW-16). */
async function open(page: Page, request: PlainRequest): Promise<void> {
  await page.evaluate((r) => window.ssFixture.present(r), request);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);
}

/** Presses the dialog's own button from the page, in the same task as the call before it (no actionability wait, no delay). */
const press = (page: Page, which: 'accept' | 'decline'): Promise<void> =>
  page.evaluate((w) => document.querySelector<HTMLElement>(`ss-dialog-presenter dialog ss-button${w === 'accept' ? '[data-ss-no-dwell]' : ':not([data-ss-no-dwell])'}`)?.click(), which);

const decisions = (page: Page): Promise<string[]> => page.evaluate(() => window.ssFixture.decisions);

/** Esc and close() settle on a later task, so every assertion about an outcome polls. */
const expectDecisions = (page: Page, expected: string[]) =>
  expect.poll(() => decisions(page)).toEqual(expected);

const opener = (page: Page) => page.getByRole('button', { name: 'Book Garden room' });

const activeInfo = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName ?? null,
      text: el?.textContent ?? null,
      insideDialog: el?.closest('dialog') != null,
    };
  });

axeMatrix(SPECS, (page) => open(page, CONFIRM));

test('accessibility tree: a named dialog with heading, text, every line, then No before Yes', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  // VERIFY IN PLAYWRIGHT: the dialog role appears with its aria-labelledby name in the snapshot.
  await expect(page.getByRole('dialog')).toMatchAriaSnapshot(`
    - dialog "Book this room?":
      - heading "Book this room?" [level=2]
      - paragraph: Garden room, 2 nights, ₹9,000. Non-refundable.
      - term: Room cost
      - definition: ₹8,400
      - term: Cleaning fee
      - definition: ₹600
      - term: Total
      - definition: ₹9,000
      - button "No, go back"
      - button "Yes, book it"
  `);
});

test('consent: the whole request text is shown verbatim in a bordered box', async ({ page }, testInfo) => {
  expect(REQUEST_TEXT.length).toBeGreaterThan(140);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONSENT);
  const quote = page.locator(`${DIALOG} .ss-dialog-quote`);
  await expect(quote).toHaveText(REQUEST_TEXT);
  const border = await quote.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { style: cs.borderTopStyle, width: Number.parseFloat(cs.borderTopWidth) };
  });
  expect(border.style).toBe('solid');
  expect(border.width).toBeGreaterThanOrEqual(1);
  await expect(page.getByRole('button', { name: "Don't allow" })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
});

for (const mode of MODES) {
  test(`opens modal with focus on the heading, never on a button (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    await opener(page).focus();
    await open(page, CONFIRM);
    expect(await activeInfo(page)).toEqual({ tag: 'H2', text: 'Book this room?', insideDialog: true });
    const dialog = await page.locator(DIALOG).evaluate((el) => ({
      modal: el.matches(':modal'),
      labelledBy: el.getAttribute('aria-labelledby'),
      headingId: el.querySelector('h2')?.id ?? null,
      headingTabindex: el.querySelector('h2')?.getAttribute('tabindex') ?? null,
    }));
    expect(dialog.modal).toBe(true);
    expect(dialog.labelledBy).not.toBeNull();
    expect(dialog.labelledBy).toBe(dialog.headingId);
    expect(dialog.headingTabindex).toBe('-1');
  });
}

test('markup: the safe choice is first, nothing is the default, no form, no autofocus on a button', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  const facts = await page.locator(DIALOG).evaluate((dialog) => {
    const buttons = [...dialog.querySelectorAll('button')];
    return {
      labels: buttons.map((b) => b.textContent),
      types: buttons.map((b) => b.type),
      autofocus: [...dialog.querySelectorAll('[autofocus]')].map((el) => el.tagName),
      forms: dialog.querySelectorAll('form').length,
      submitters: dialog.querySelectorAll('button[type="submit"], input[type="submit"]').length,
      dialogAutofocusTargetIsButton: dialog.querySelector('button[autofocus]') !== null,
    };
  });
  expect(facts.labels).toEqual(['No, go back', 'Yes, book it']);
  expect(facts.types).toEqual(['button', 'button']);
  expect(facts.autofocus).toEqual(['H2']);
  expect(facts.forms).toBe(0);
  expect(facts.submitters).toBe(0);
  expect(facts.dialogAutofocusTargetIsButton).toBe(false);
});

test('Enter or Space on the heading does nothing; the dialog stays open and unanswered', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectDecisions(page, []);
});

test('Tab order: heading, No, Yes; focus stays inside the modal', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await opener(page).focus();
  await open(page, CONFIRM);
  const seen: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    const info = await activeInfo(page);
    // Past the last control the browser may hand focus to its own UI (body here); it never
    // reaches the page behind the modal.
    expect(info.insideDialog || info.tag === 'BODY').toBe(true);
    seen.push(info.text ?? '');
  }
  expect(seen.slice(0, 2)).toEqual(['No, go back', 'Yes, book it']);
  expect(seen).not.toContain('Book Garden room');
  await expectDecisions(page, []);
});

test('Escape is a refusal: resolves decline, closes, returns focus to the opener', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await opener(page).focus();
  await open(page, CONFIRM);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectDecisions(page, ['decline']);
  await expect(opener(page)).toBeFocused();
  expect(await page.locator('dialog').count()).toBe(0);
  expect(await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.isOpen)).toBe(false);
});

test('Escape while "Yes" has focus is still a refusal', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  await page.getByRole('button', { name: 'Yes, book it' }).focus();
  await page.keyboard.press('Escape');
  await expectDecisions(page, ['decline']);
});

test('only a click on "Yes" accepts; closing in any other way refuses', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await opener(page).focus();

  await open(page, CONFIRM);
  await page.getByRole('button', { name: 'Yes, book it' }).click();
  await expectDecisions(page, ['accept']);
  await expect(opener(page)).toBeFocused();

  await open(page, CONFIRM);
  await page.getByRole('button', { name: 'No, go back' }).click();
  await expectDecisions(page, ['accept', 'decline']);

  await open(page, CONFIRM);
  await page.evaluate(() => document.querySelector('dialog')?.close('accept')); // returnValue is ignored
  await expectDecisions(page, ['accept', 'decline', 'decline']);

  await open(page, CONFIRM);
  await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.dismiss()); // port-owned timeout
  await expectDecisions(page, ['accept', 'decline', 'decline', 'decline']);

  await open(page, CONFIRM);
  await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.remove()); // page torn down
  await expectDecisions(page, ['accept', 'decline', 'decline', 'decline', 'decline']);
});

test('keyboard: Enter on "Yes" accepts, Space on "No" refuses', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  await page.getByRole('button', { name: 'Yes, book it' }).focus();
  await page.keyboard.press('Enter');
  await expectDecisions(page, ['accept']);
  await open(page, CONFIRM);
  await page.getByRole('button', { name: 'No, go back' }).focus();
  await page.keyboard.press('Space');
  await expectDecisions(page, ['accept', 'decline']);
});

test('dwell: "Yes" is under data-ss-no-dwell, "No" is not', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONSENT);
  const flags = await page.locator(`${DIALOG} button`).evaluateAll((buttons) =>
    buttons.map((b) => [b.textContent, b.closest('[data-ss-no-dwell]') !== null]),
  );
  expect(flags).toEqual([
    ["Don't allow", false],
    ['Allow', true],
  ]);
});

test('a second present() while one is open is refused and leaves the first untouched', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  await page.evaluate((r) => window.ssFixture.present(r), CONSENT);
  await expect.poll(() => decisions(page)).toEqual(['error:ss-dialog-presenter: busy']);
  await expect(page.getByRole('dialog', { name: 'Book this room?' })).toBeVisible();
  expect(await page.locator('dialog').count()).toBe(1);
  await page.keyboard.press('Escape');
  await expectDecisions(page, ['error:ss-dialog-presenter: busy', 'decline']);
});

test('an empty heading or label is refused before anything is shown', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  for (const bad of [
    { ...CONFIRM, heading: '' },
    { ...CONFIRM, declineLabel: '' },
    { ...CONFIRM, acceptLabel: '' },
  ]) {
    await page.evaluate((r) => window.ssFixture.present(r), bad);
  }
  await expect
    .poll(() => decisions(page))
    .toEqual(Array.from({ length: 3 }, () => 'error:ss-dialog-presenter: invalid-request'));
  expect(await page.locator('dialog').count()).toBe(0);
});

test('a presenter that cannot open leaves nothing behind and rejects', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    HTMLDialogElement.prototype.showModal = () => {
      throw new Error('boom');
    };
  });
  await page.evaluate((r) => window.ssFixture.present(r), CONFIRM);
  await expect.poll(() => decisions(page)).toEqual(['error:boom']);
  expect(await page.locator('dialog').count()).toBe(0);
  expect(await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.isOpen)).toBe(false);
});

test('a removed opener does not break closing', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await opener(page).focus();
  await open(page, CONFIRM);
  await page.evaluate(() => document.querySelector('ss-button')?.remove());
  await page.getByRole('button', { name: 'Yes, book it' }).click();
  await expectDecisions(page, ['accept']);
});

test('an explicit opener gets the focus back, not the previously focused element', async ({ page }, testInfo) => {
  const specs: readonly FixtureSpec[] = [
    { tag: 'ss-button', attrs: { label: 'First' } },
    { tag: 'ss-button', attrs: { label: 'Second' } },
    { tag: 'ss-dialog-presenter' },
  ];
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs });
  await page.getByRole('button', { name: 'First' }).focus();
  await page.evaluate((r) => {
    const second = document.querySelectorAll('ss-button button')[1];
    window.ssFixture.present({ ...r, opener: second instanceof HTMLElement ? second : null });
  }, CONFIRM);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Second' })).toBeFocused();
});

for (const mode of MODES) {
  test(`buttons: full-size targets, ring, and at least twice the gap apart (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    await open(page, CONFIRM);
    const no = page.getByRole('button', { name: 'No, go back' });
    const yes = page.getByRole('button', { name: 'Yes, book it' });
    const [a, b] = [await no.boundingBox(), await yes.boundingBox()];
    if (a === null || b === null) throw new Error('buttons have no box');
    expect(a.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    expect(b.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    const horizontal = b.x - (a.x + a.width);
    const vertical = b.y - (a.y + a.height);
    const separation = Math.max(horizontal, vertical);
    // The CSS gap is exactly twice the mode gap. A box position is a float, and a fractional one (the
    // dialog is centred on a page whose lines are 1.6 x 22.5 px tall) comes back from Firefox as
    // 31.99997 for a true 32: the 0.01 px slack is that rounding, not a smaller gap (a 1 px loss fails).
    const EPSILON = 0.01;
    expect(separation).toBeGreaterThanOrEqual(EXPECTED[mode].gap * 2 - EPSILON);
    if (mode !== 'lean') {
      // assets.md §4A.7: stacked, "No" above "Yes", same left edge, full width.
      expect(vertical).toBeGreaterThanOrEqual(EXPECTED[mode].gap * 2 - EPSILON);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1);
      expect(Math.abs(a.width - b.width)).toBeLessThan(1);
    }
    await no.focus();
    await page.keyboard.press('Tab');
    await expect(yes).toBeFocused();
    const ring = await readFocusRing(yes);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${String(EXPECTED[mode].ring)}px`);
    expect(ring.color).toBe(ring.expectedColor);
  });
}

// The shell sets data-ss-mode on the presenter itself (shell/modes.ts) because a dialog that sits in
// <body> has no ancestor that carries it. The stacking rule must work from that alone.
for (const mode of ['lean', ...MODES.filter((m) => m !== 'lean')] as const) {
  test(`buttons stack from the mode on the presenter alone, with no mode on any ancestor (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.evaluate((m) => {
      document.documentElement.removeAttribute('data-ss-mode');
      document.querySelector('ss-dialog-presenter')?.setAttribute('data-ss-mode', m);
    }, mode);
    expect(await page.locator('ss-dialog-presenter').evaluate((el) => el.parentElement?.closest('[data-ss-mode]') ?? null)).toBeNull();
    await open(page, CONFIRM);
    // The buttons are full width in these modes, so a wrapping row also looks stacked; the direction is what the rule sets.
    const direction = await page.locator('ss-dialog-presenter .ss-dialog-actions').evaluate((el) => getComputedStyle(el).flexDirection);
    expect(direction).toBe(mode === 'lean' ? 'row' : 'column');
    const [a, b] = [await page.getByRole('button', { name: 'No, go back' }).boundingBox(), await page.getByRole('button', { name: 'Yes, book it' }).boundingBox()];
    if (a === null || b === null) throw new Error('buttons have no box');
    expect(a.height).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    const EPSILON = 0.01; // box positions are floats (see the per-mode test above)
    if (mode === 'lean') {
      expect(b.x).toBeGreaterThan(a.x + a.width); // side by side, as before
      expect(Math.abs(a.y - b.y)).toBeLessThan(1);
    } else {
      expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(EXPECTED[mode].gap * 2 - EPSILON); // "No" above "Yes"
      expect(Math.abs(a.x - b.x)).toBeLessThan(1);
      expect(Math.abs(a.width - b.width)).toBeLessThan(1);
    }
  });
}

test('the heading ring shows when the dialog is opened by keyboard', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.keyboard.press('Tab'); // keyboard modality
  await expect(opener(page)).toBeFocused();
  await open(page, CONFIRM);
  const ring = await readFocusRing(page.locator(`${DIALOG} h2`));
  expect(ring.focusVisible).toBe(true);
  expect(ring.style).toBe('solid');
});

test('text is rendered as text: markup in any string never becomes elements (R4)', async ({ page }, testInfo) => {
  const evil = '<img src=x onerror="window.name=\'pwned\'">';
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, {
    heading: evil,
    paragraphs: [evil],
    lines: [{ term: evil, value: evil }],
    quote: evil,
    declineLabel: evil,
    acceptLabel: evil,
  });
  expect(await page.locator(`${DIALOG} img`).count()).toBe(0);
  await expect(page.locator(`${DIALOG} h2`)).toHaveText(evil);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.name)).toBe('');
});

test('forced colours: the dialog keeps a visible border and both buttons stay readable', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'large-simple', theme: 'light', specs: SPECS });
  await open(page, CONFIRM);
  const styles = await page.locator(DIALOG).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { border: Number.parseFloat(cs.borderTopWidth), bg: cs.backgroundColor, fg: cs.color };
  });
  expect(styles.border).toBeGreaterThanOrEqual(2);
  expect(styles.bg).not.toBe(styles.fg);
});

for (const mode of MODES) {
  test(`reflow at 320 px and text spacing: fits the viewport, scrolls only inside itself (${mode})`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, {
      mode,
      theme: 'light',
      specs: SPECS,
      viewport: { width: 320, height: 640 },
    });
    await open(page, CONSENT);
    const measure = (): Promise<{ sideways: boolean; dialogSideways: boolean; inside: boolean }> =>
      page.evaluate(() => {
        const dialog = document.querySelector('ss-dialog-presenter > dialog');
        if (dialog === null) throw new Error('no dialog');
        const r = dialog.getBoundingClientRect();
        const doc = document.documentElement;
        return {
          sideways: doc.scrollWidth > doc.clientWidth,
          dialogSideways: dialog.scrollWidth > dialog.clientWidth + 1,
          inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        };
      });
    const fine = { sideways: false, dialogSideways: false, inside: true };
    expect(await measure()).toEqual(fine);
    // WCAG 1.4.12 minimum values, as in harness.reflowMatrix.
    await page.addStyleTag({
      content:
        '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-block-end: 2em !important; }',
    });
    expect(await measure()).toEqual(fine);
    // Both choices stay reachable: focusing scrolls them into the dialog's visible area.
    const yes = page.getByRole('button', { name: 'Allow', exact: true });
    await yes.focus();
    const [box, dialogBox] = [await yes.boundingBox(), await page.locator(DIALOG).boundingBox()];
    if (box === null || dialogBox === null) throw new Error('no boxes');
    expect(box.y + box.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height + 1);
    expect(box.y).toBeGreaterThanOrEqual(dialogBox.y - 1);
    // A dialog that scrolls must still pass axe (scrollable-region-focusable). axe reports
    // text scrolled out of view as an incomplete colour-contrast check; contrast itself is
    // proven by the axe matrix above, where nothing is scrolled.
    const axe = await page.evaluate(() => window.ssFixture.runAxe());
    expect(axe.violations).toEqual([]);
    expect(axe.incomplete.filter((entry) => !entry.startsWith('color-contrast'))).toEqual([]);
  });
}

for (const [name, request] of [
  ['confirm', CONFIRM],
  ['consent', CONSENT],
] as const) {
  test(`the body describes the dialog: sentence, lines and quote are read on open, still role=dialog (${name}, D-82)`, async ({
    page,
  }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await open(page, request);
    const dialog = page.getByRole('dialog');
    await expect(page.getByRole('alertdialog')).toHaveCount(0); // the screen reader matrix decides later
    await expect(dialog).toHaveAccessibleName(request.heading);
    const wanted = [
      ...(request.paragraphs ?? []),
      ...(request.lines ?? []).flatMap((l) => [l.term, l.value]),
      ...(request.quote === undefined ? [] : [request.quote]),
    ];
    const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const part of wanted) await expect(dialog).toHaveAccessibleDescription(new RegExp(escape(part)));
    // The description is the one wrapper around the body: not the heading, not the buttons.
    const shape = await dialog.evaluate((el) => {
      const target = document.getElementById(el.getAttribute('aria-describedby') ?? '');
      return {
        inside: target !== null && el.contains(target),
        text: target?.textContent ?? '',
        parent: target?.parentElement === el,
      };
    });
    expect(shape.inside).toBe(true);
    expect(shape.parent).toBe(true);
    expect(shape.text).not.toContain(request.heading);
    expect(shape.text).not.toContain(request.acceptLabel);
    expect(shape.text).not.toContain(request.declineLabel);
  });
}

test('a heading-only request has no body, so no aria-describedby points at nothing (D-82)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await open(page, { heading: 'Go on?', declineLabel: 'No', acceptLabel: 'Yes' });
  await expect(page.getByRole('dialog')).not.toHaveAttribute('aria-describedby', /.*/);
});

test('a review line whose value is false or undefined is refused, and never printed (D-82, I4)', async ({
  page,
}, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const bad: [string, unknown][] = [
    ['false value', { term: 'Pets', value: false }],
    ['undefined value', { term: 'Late arrival', value: undefined }],
    ['undefined term', { term: undefined, value: '₹600' }],
  ];
  for (const [label, line] of bad) {
    await page.evaluate((l) => {
      window.ssFixture.decisions.length = 0;
      window.ssFixture.present({
        heading: 'Book this room?',
        lines: [{ term: 'Total', value: '₹9,000' }, l as { term: string; value: string }],
        declineLabel: 'No, go back',
        acceptLabel: 'Yes, book it',
      });
    }, line);
    await expect.poll(() => decisions(page), label).toEqual(['error:ss-dialog-presenter: invalid-request']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const body = (await page.locator('body').textContent()) ?? '';
    expect(body, label).not.toMatch(/\b(false|undefined)\b/);
  }
});

// ---- NEW-16: the arming window (DIALOG_ARM_MS = 500) -----------------------------------------------------------
// A tremor or a double tap on "Book this room" must not act on a dialog the visitor has not seen. The same rule is
// proven on the hotel in tests/fault/fx04-duplicate-tap.spec.ts, and for voice and head in tests/voice and tests/head.
test.describe('arming window', () => {
  test('presses on either button in the first moment are ignored, not queued: the dialog stays and nothing resolves', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.evaluate((r) => {
      window.ssFixture.present(r);
      for (const which of ['accept', 'decline', 'accept']) {
        document.querySelector<HTMLElement>(`ss-dialog-presenter dialog ss-button${which === 'accept' ? '[data-ss-no-dwell]' : ':not([data-ss-no-dwell])'}`)?.click();
      }
    }, CONFIRM);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);
    await page.waitForTimeout(100); // a queued press would have landed by now
    expect(await decisions(page)).toEqual([]);
    await expect(page.getByRole('dialog')).toBeVisible();
    await press(page, 'accept'); // armed now: one press works, once
    await expectDecisions(page, ['accept']);
  });

  test('a tap at 200 ms is ignored, a tap at 600 ms works (fake clock: no race)', async ({ page }, testInfo) => {
    await page.clock.install();
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await page.evaluate((r) => window.ssFixture.present(r), CONFIRM);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.clock.runFor(200);
    await press(page, 'accept');
    await press(page, 'decline');
    expect(await decisions(page)).toEqual([]);
    expect(await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.armed)).toBe(false);
    await page.clock.runFor(400);
    expect(await page.evaluate(() => document.querySelector('ss-dialog-presenter')?.armed)).toBe(true);
    await press(page, 'accept');
    await expectDecisions(page, ['accept']);
  });

  test('the window is the same for "No": a decline at 200 ms is ignored too, at 600 ms it works', async ({ page }, testInfo) => {
    await page.clock.install();
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await page.evaluate((r) => window.ssFixture.present(r), CONFIRM);
    await page.clock.runFor(200);
    await press(page, 'decline');
    expect(await decisions(page)).toEqual([]);
    await page.clock.runFor(400);
    await press(page, 'decline');
    await expectDecisions(page, ['decline']);
  });

  test('a held key is never a press: an auto-repeat keydown on the dialog is cancelled, a first press is not', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await open(page, CONFIRM);
    const cancelled = (repeat: boolean): Promise<boolean> =>
      page.evaluate((r) => {
        const target = document.querySelector('ss-dialog-presenter dialog ss-button button') as HTMLElement;
        const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: r, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }, repeat);
    expect(await cancelled(true)).toBe(true);
    expect(await cancelled(false)).toBe(false);
  });

  test('nothing else changes: no focus change (still the heading), Esc still closes at once, no extra element or attribute', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.evaluate((r) => window.ssFixture.present(r), CONFIRM);
    await expect(page.getByRole('dialog')).toBeVisible();
    expect((await activeInfo(page)).text).toBe('Book this room?'); // the h2, never a button
    expect(await page.locator('ss-dialog-presenter dialog').evaluate((d) => d.getAttributeNames().sort())).toEqual(['aria-describedby', 'aria-labelledby', 'open']);
    await page.keyboard.press('Escape'); // not a button press: a refusal is always allowed
    await expectDecisions(page, ['decline']);
  });
});
