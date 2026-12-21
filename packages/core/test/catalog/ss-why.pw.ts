/**
 * ss-why tests: shell chrome that draws a LayoutWhy (types/why.ts) inside a native disclosure.
 * Contract: docs/accessibility.md §5.9 (disclosure), content.md §3 (copy keys, no plural rules).
 * Privacy (R6): the report is drawn and never written anywhere. The expected English is the
 * oracle (content.md wording), not read back from the copy file.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { LayoutWhy } from '../../src/types/why';
import { HI_COPY, installCopySwitch, setCopy } from './copy-switch';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, readFocusRing, reflowMatrix } from './harness';
import type { AfterMount } from './harness';

const TITLE = 'Why this screen looks like this';

/** A large-simple screen: every group is present, the pointer band is the slow one. */
const RICH = {
  v: 1,
  step: 'room',
  preset: 'large-simple',
  classId: 'C3',
  structural: { chunking: 'few', choice: 'cards', nav: 'linear', modality: 'visual', scan: false },
  chunkLimit: 3,
  pages: 2,
  target: { px: 64, floorPx: 56, floorFrom: 'raised', gapPx: 16, pointer: 'slower' },
  estimateS: 42,
  rejected: [
    { kind: 'target', px: 56, reason: 'cost' },
    { kind: 'target', px: 72, reason: 'cost' },
    { kind: 'pages', count: 1, reason: 'limit' },
    { kind: 'choice', component: 'ss-choice-cards', reason: 'invariant' },
  ],
} as const satisfies LayoutWhy;

/** The other end: no preset, no limit, one screen, nothing rejected, a one-second estimate. */
const PLAIN = {
  v: 1,
  step: 'room',
  classId: 'C1',
  structural: { chunking: 'all', choice: 'list', nav: 'free', modality: 'conversational', scan: true },
  chunkLimit: null,
  pages: 1,
  target: { px: 44, floorPx: 44, floorFrom: 'preset', gapPx: 8, pointer: 'faster' },
  estimateS: 1,
  rejected: [],
} as const satisfies LayoutWhy;

const spec = (why: unknown, attrs: Readonly<Record<string, string>> = { 'preset-name': 'Large and simple' }): readonly FixtureSpec[] => [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
  { tag: 'ss-why', attrs, props: { why } },
  { tag: 'ss-button', attrs: { label: 'Done' } },
];

const SPECS = spec(RICH);

const expand: AfterMount = async (page) => {
  await page.locator('ss-why summary').click();
  await expect(page.getByText('Shows a few things at a time.')).toBeVisible();
};

axeMatrix(SPECS, undefined, 'closed');
axeMatrix(SPECS, expand, 'open');
reflowMatrix(SPECS, expand, 'open');

interface Shown {
  readonly summary: string;
  readonly labels: string[];
  readonly lists: string[][];
  readonly estimate: string;
}

const shown = (page: Page): Promise<Shown> =>
  page.locator('ss-why').evaluate((host) => ({
    summary: host.querySelector('summary')?.textContent ?? '',
    labels: [...host.querySelectorAll('.ss-why-label')].map((el) => el.textContent ?? ''),
    lists: [...host.querySelectorAll('ul')].map((ul) => [...ul.querySelectorAll('li')].map((li) => li.textContent ?? '')),
    estimate: host.querySelector('.ss-why-estimate')?.textContent ?? '',
  }));

test('accessibility tree: a disclosure named by its summary, then three named lists', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // VERIFY IN PLAYWRIGHT: Chromium exposes <details> as a group named by its <summary>.
  await expect(page.locator('ss-why')).toMatchAriaSnapshot(`- group: ${TITLE}`);
  await page.locator('ss-why summary').click();
  await expect(page.locator('ss-why')).toMatchAriaSnapshot(`
    - group:
      - text: ${TITLE}
      - paragraph: How this screen is arranged
      - list "How this screen is arranged":
        - listitem: "Your setting: Large and simple."
        - listitem: Shows a few things at a time.
        - listitem: Choices appear as cards.
        - listitem: Steps follow one after another.
        - listitem: Set up for reading and tapping.
        - listitem: Controls are used directly.
        - listitem: No more than 3 on one screen.
        - listitem: This step is split over 2 screens.
      - paragraph: Size and spacing
      - list "Size and spacing":
        - listitem: Buttons and choices are at least 64 px.
        - listitem: That is larger than usual for your settings, to give your taps more room.
        - listitem: "Space between controls: 16 px."
        - listitem: "Sized for how you tap: unhurried taps."
      - paragraph: "Estimated time for this step with this layout: about 42 seconds. It is a calculation, not a measurement of you."
      - paragraph: Options that were not used
      - list "Options that were not used":
        - listitem: "Buttons of 56 px were not used. Reason: estimated to take longer."
        - listitem: "Buttons of 72 px were not used. Reason: estimated to take longer."
        - listitem: "One screen for everything was not used. Reason: more on one screen than your settings allow."
        - listitem: "Choice cards were not used. Reason: some choices would be hidden without saying how many."
  `);
});

test('a full report: every line, in order, from the copy table', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  expect(await shown(page)).toEqual({
    summary: TITLE,
    labels: ['How this screen is arranged', 'Size and spacing', 'Options that were not used'],
    lists: [
      [
        'Your setting: Large and simple.',
        'Shows a few things at a time.',
        'Choices appear as cards.',
        'Steps follow one after another.',
        'Set up for reading and tapping.',
        'Controls are used directly.',
        'No more than 3 on one screen.',
        'This step is split over 2 screens.',
      ],
      [
        'Buttons and choices are at least 64 px.',
        'That is larger than usual for your settings, to give your taps more room.',
        'Space between controls: 16 px.',
        'Sized for how you tap: unhurried taps.',
      ],
      [
        'Buttons of 56 px were not used. Reason: estimated to take longer.',
        'Buttons of 72 px were not used. Reason: estimated to take longer.',
        'One screen for everything was not used. Reason: more on one screen than your settings allow.',
        'Choice cards were not used. Reason: some choices would be hidden without saying how many.',
      ],
    ],
    estimate:
      'Estimated time for this step with this layout: about 42 seconds. It is a calculation, not a measurement of you.',
  });
});

test('the other end: no preset, no limit, one screen, a one-second estimate, nothing rejected', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec(PLAIN, {}) });
  expect(await shown(page)).toEqual({
    summary: TITLE,
    labels: ['How this screen is arranged', 'Size and spacing'],
    lists: [
      [
        'Shows everything together.',
        'Choices appear as a plain list.',
        'You can move around freely.',
        'Set up for speaking and listening.',
        'Controls can be stepped through one by one.',
        'There is no limit on how much shows on one screen.',
        'This step fits on one screen.',
      ],
      [
        'Buttons and choices are at least 44 px.',
        'That is the usual size for your settings.',
        'Space between controls: 8 px.',
        'Sized for how you tap: quick taps.',
      ],
    ],
    estimate: 'Estimated time for this step with this layout: about 1 second. It is a calculation, not a measurement of you.',
  });
});

test('small cases: the typical band, a limit of one is not repeated, rejected pages and a choice list', async ({ page }, testInfo) => {
  const why = {
    ...RICH,
    structural: { ...RICH.structural, chunking: 'one', choice: 'list' },
    chunkLimit: 1,
    pages: 1,
    target: { ...RICH.target, pointer: 'typical', floorFrom: 'preset' },
    rejected: [
      { kind: 'pages', count: 2, reason: 'cost' },
      { kind: 'choice', component: 'ss-choice-list', reason: 'catalog' },
      { kind: 'target', px: 44, reason: 'floor' },
    ],
  };
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec(why) });
  const out = await shown(page);
  expect(out.lists[0]).toEqual([
    'Your setting: Large and simple.',
    'Shows one thing at a time.',
    'Choices appear as a plain list.',
    'Steps follow one after another.',
    'Set up for reading and tapping.',
    'Controls are used directly.',
    'This step fits on one screen.', // no "No more than 1 on one screen."
  ]);
  expect(out.lists[1]?.at(-1)).toBe('Sized for how you tap: everyday taps.');
  expect(out.lists[2]).toEqual([
    'Splitting this step over 2 screens was not used. Reason: estimated to take longer.',
    'A plain list of choices was not used. Reason: not available here.',
    'Buttons of 44 px were not used. Reason: smaller than your settings allow.',
  ]);
});

test('the preset line needs both the report and the name; a component this element does not know is left out', async ({ page }, testInfo) => {
  const unknown = { ...RICH, rejected: [{ kind: 'choice', component: 'ss-not-a-choice', reason: 'catalog' }] };
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec(unknown, {}) });
  const out = await shown(page);
  expect(out.lists[0]?.some((line) => line.startsWith('Your setting'))).toBe(false); // report has a preset, caller gave no name
  expect(out.labels).toEqual(['How this screen is arranged', 'Size and spacing']); // nothing left to list as rejected
  await page.locator('ss-why').evaluate((el, next) => {
    (el as HTMLElement & { why: unknown }).why = next;
    el.setAttribute('preset-name', 'Large and simple');
  }, PLAIN);
  expect((await shown(page)).lists[0]?.some((line) => line.startsWith('Your setting'))).toBe(false); // name given, report has no preset
});

test('no report, or a version this element does not know, draws nothing and leaves the page', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec(null) });
  expect(await page.locator('ss-why').evaluate((el) => el.childElementCount)).toBe(0);
  expect(await page.locator('ss-why').boundingBox()).toBeNull();
  const set = (value: unknown): Promise<void> =>
    page.locator('ss-why').evaluate((el, v) => void ((el as HTMLElement & { why: unknown }).why = v), value);
  await set(RICH);
  await expect(page.locator('ss-why summary')).toHaveText(TITLE);
  await set({ ...RICH, v: 2 });
  expect(await page.locator('ss-why').evaluate((el) => el.childElementCount)).toBe(0);
  await set(RICH);
  await expect(page.locator('ss-why summary')).toHaveText(TITLE);
});

test('keyboard: Tab reaches the summary, Enter and Space toggle it, Tab goes on to the next control', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const summary = page.locator('ss-why summary');
  const open = (): Promise<boolean> => page.locator('ss-why details').evaluate((d) => (d as HTMLDetailsElement).open);
  await page.keyboard.press('Tab');
  await expect(summary).toBeFocused();
  expect(await open()).toBe(false);
  await expect(page.getByText('Shows a few things at a time.')).toBeHidden();
  await page.keyboard.press('Enter');
  expect(await open()).toBe(true);
  await expect(page.getByText('Shows a few things at a time.')).toBeVisible();
  await page.keyboard.press('Space');
  expect(await open()).toBe(false);
  await page.keyboard.press('Space');
  expect(await open()).toBe(true);
  // The text is not a tab stop: the next stop is the button after the report.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
});

test('host focus() puts focus on the summary', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-why').evaluate((el) => el.focus());
  await expect(page.locator('ss-why summary')).toBeFocused();
});

for (const mode of MODES) {
  test(`summary is a full-size target with the focus ring; the list gap is the mode's (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const summary = page.locator('ss-why summary');
    expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(EXPECTED[mode].target);
    await page.keyboard.press('Tab');
    const ring = await readFocusRing(summary);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe(`${String(EXPECTED[mode].ring)}px`);
    expect(ring.color).toBe(ring.expectedColor);
    await page.keyboard.press('Enter');
    expect(await page.locator('ss-why .ss-why-body').evaluate((el) => getComputedStyle(el).rowGap)).toBe(`${String(EXPECTED[mode].gap)}px`);
  });
}

test('nothing here rates the person: the pointer band reads "sized for how you tap" in all three', async ({ page }, testInfo) => {
  const seen: string[] = [];
  for (const pointer of ['faster', 'typical', 'slower'] as const) {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec({ ...RICH, target: { ...RICH.target, pointer } }) });
    const line = (await shown(page)).lists[1]?.at(-1) ?? '';
    expect(line).toMatch(/^Sized for how you tap: [a-z]+ taps\.$/);
    seen.push(line);
  }
  expect(new Set(seen).size).toBe(3);
  // No word that ranks, scores or names a limit of the person, anywhere in a full report.
  const all = (await shown(page)).lists.flat().join(' ') + ' ' + (await shown(page)).estimate;
  expect(all).not.toMatch(/\b(slow|slower|fast|faster|poor|weak|bad|better|worse|score|rating|ability|disab\w*|impair\w*|difficult\w*|struggl\w*|mistake\w*|error\w*)\b/i);
});

test('render only: the report is not written to an attribute, a dataset, storage, the console or an event, and cannot be read back', async ({ page }, testInfo) => {
  const logs: string[] = [];
  page.on('console', (message) => logs.push(message.text()));
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssFixture.listen('ss-why'));
  await page.locator('ss-why summary').click();
  const facts = await page.locator('ss-why').evaluate((host) => {
    const el = host as HTMLElement & { why?: unknown };
    const attrs = [...host.querySelectorAll('*'), host].flatMap((node) => [...node.attributes].map((a) => `${a.name}=${a.value}`));
    return {
      back: el.why,
      json: JSON.stringify(host),
      datasets: [...host.querySelectorAll('*'), host].flatMap((node) => Object.keys((node as HTMLElement).dataset)),
      attrs,
      storage: localStorage.length + sessionStorage.length,
      html: host.innerHTML,
    };
  });
  expect(facts.back).toBeUndefined();
  expect(facts.json).toBe('{}');
  expect(facts.datasets).toEqual([]);
  expect(facts.attrs.filter((a) => !/^(preset-name|id|class|aria-labelledby|text|open)(=|$)/.test(a))).toEqual([]);
  expect(facts.storage).toBe(0);
  // Fields of the report that are not words on the screen never appear in the page.
  for (const hidden of ['classId', 'floorPx', 'C3', '"room"', 'estimateS', 'chunkLimit']) expect(facts.html).not.toContain(hidden);
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual([]);
  expect(logs).toEqual([]);
});

test('a new report redraws in place: the open state stays, the old lines go', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-why summary').click();
  await page.locator('ss-why summary').focus();
  await page.locator('ss-why').evaluate((el, next) => void ((el as HTMLElement & { why: unknown }).why = next), PLAIN);
  expect(await page.locator('ss-why details').evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
  await expect(page.getByText('Shows everything together.')).toBeVisible();
  await expect(page.getByText('Shows a few things at a time.')).toHaveCount(0);
  await expect(page.locator('ss-why summary')).toBeFocused();
  expect(await page.locator('ss-why details').count()).toBe(1);
});

test('language switch: title, group labels and lines follow the copy table; a missing key shows the key (D-54)', async ({ page }, testInfo) => {
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-why summary').click();
  await setCopy(page, {
    ...HI_COPY,
    'why.title': { text: 'यह स्क्रीन ऐसी क्यों दिखती है' },
    'why.group.layout': { text: 'स्क्रीन की बनावट' },
    'why.group.size': { text: 'आकार और जगह' },
    'why.group.rejected': { text: 'जो विकल्प नहीं लिए गए' },
    'why.preset': { text: 'आपकी सेटिंग: ⟦P1⟧।', params: ['name'] },
    'why.chunking.few': { text: 'एक बार में कुछ चीज़ें।' },
    'why.limit.some': { text: 'एक स्क्रीन पर ⟦N1⟧ से ज़्यादा नहीं।', params: ['count'] },
  });
  await expect(page.locator('ss-why summary')).toHaveText('यह स्क्रीन ऐसी क्यों दिखती है');
  expect(await page.locator('ss-why details').evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
  await expect(page.getByRole('list', { name: 'स्क्रीन की बनावट' })).toBeVisible();
  await expect(page.getByText('आपकी सेटिंग: Large and simple।')).toBeVisible();
  await expect(page.getByText('एक स्क्रीन पर 3 से ज़्यादा नहीं।')).toBeVisible();
  await expect(page.getByText('why.target.size')).toBeVisible(); // not in this table: the key shows
});

test('text is inert: markup in copy or in the preset name is shown as text, never parsed (R4)', async ({ page }, testInfo) => {
  const hostile = '<img src=x onerror="window.pwned=1"><b>x</b>';
  await installCopySwitch(page, testInfo);
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: spec(RICH, { 'preset-name': hostile }) });
  await setCopy(page, { meta: { locale: 'en-IN', version: 1 }, 'why.title': { text: hostile }, 'why.preset': { text: '⟦P1⟧', params: ['name'] } });
  await expect(page.locator('ss-why summary')).toHaveText(hostile);
  await expect(page.locator('ss-why li').first()).toHaveText(hostile);
  expect(await page.locator('ss-why').evaluate((el) => el.querySelectorAll('img, b').length)).toBe(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
