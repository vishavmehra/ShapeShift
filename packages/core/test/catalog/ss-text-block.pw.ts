/**
 * ss-text-block tests. Contract: no accessibility.md §5 row yet (see report); rules from
 * §3 (reading text), config-and-thresholds.md §5 (size, line height, max line), api-contracts.md
 * §10H (peer strings are text nodes, never HTML).
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, reflowMatrix } from './harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Answer' } },
  {
    tag: 'ss-text-block',
    attrs: { text: 'Breakfast is included.\n\nCheck-in is from 14:00,\nafter housekeeping.' },
  },
  { tag: 'ss-text-block', attrs: { text: 'A single paragraph on its own.' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: one paragraph per blank-line-separated block', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "Answer" [level=1]
    - paragraph: Breakfast is included.
    - paragraph: Check-in is from 14:00, after housekeeping.
    - paragraph: A single paragraph on its own.
  `);
});

test('long text is never cut: 3,000 characters in, 3,000 characters out, no clipping at 320 px', async ({
  page,
}, testInfo) => {
  const long = Array.from({ length: 300 }, (_, i) => `word${String(i).padStart(3, '0')}`).join(' ');
  expect(long.length).toBeGreaterThan(2000); // above PEER_TEXT_MAX_CHARS: the mapper splits, this element does not
  await openFixture(page, testInfo, {
    mode: 'one-step',
    theme: 'light',
    specs: [{ tag: 'ss-text-block', attrs: { text: long } }],
    viewport: { width: 320, height: 640 },
  });
  const facts = await page.locator('ss-text-block p').evaluate((p) => ({
    text: p.textContent,
    clipped: p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1,
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  }));
  expect(facts).toEqual({ text: long, clipped: false, sideways: false });
});

for (const mode of MODES) {
  test(`type and measure follow the mode tokens (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const facts = await page.locator('ss-text-block').first().evaluate((host) => {
      const p = host.querySelector('p');
      if (p === null) throw new Error('no paragraph');
      const cs = getComputedStyle(p);
      const probe = document.createElement('div');
      probe.style.width = 'var(--ss-max-line)';
      host.append(probe);
      const maxLine = probe.getBoundingClientRect().width;
      probe.remove();
      return {
        font: Number.parseFloat(cs.fontSize),
        lineHeight: Number.parseFloat(cs.lineHeight) / Number.parseFloat(cs.fontSize),
        width: p.getBoundingClientRect().width,
        maxLine,
      };
    });
    expect(facts.font).toBe(EXPECTED[mode].textPx);
    expect(facts.lineHeight).toBeCloseTo(EXPECTED[mode].lineHeight, 2);
    expect(facts.width).toBeLessThanOrEqual(facts.maxLine + 0.5);
  });
}

test('paragraphs are separated by the mode gap', async ({ page }, testInfo) => {
  for (const mode of MODES) {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const gap = await page.locator('ss-text-block').first().evaluate((host) => {
      const [a, b] = [...host.querySelectorAll('p')].map((p) => p.getBoundingClientRect());
      if (a === undefined || b === undefined) throw new Error('need two paragraphs');
      return b.top - a.bottom;
    });
    expect(gap).toBeCloseTo(EXPECTED[mode].gap, 0);
  }
});

test('lang is inherited so a Hindi answer is read and hyphenated as Hindi', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, {
    mode: 'large-simple',
    theme: 'light',
    specs: [{ tag: 'ss-text-block', attrs: { lang: 'hi', text: 'नाश्ता शामिल है।' } }],
  });
  const lang = await page.locator('ss-text-block p').evaluate((p) => p.closest('[lang]')?.getAttribute('lang'));
  expect(lang).toBe('hi');
  await expect(page.locator('ss-text-block p')).toHaveText('नाश्ता शामिल है।');
});

test('changing the text re-renders; empty text renders nothing', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const block = page.locator('ss-text-block').first();
  await block.evaluate((el) => el.setAttribute('text', 'New.\n\nSecond.\n\nThird.'));
  await expect(block.locator('p')).toHaveText(['New.', 'Second.', 'Third.']);
  await block.evaluate((el) => el.setAttribute('text', ''));
  await expect(block.locator('p')).toHaveCount(0);
});

test('markup in the text is shown as characters and never runs (R4)', async ({ page }, testInfo) => {
  const evil = '<img src=x onerror="window.name=\'pwned\'"><script>window.name="pwned"</script>';
  await openFixture(page, testInfo, {
    mode: 'lean',
    theme: 'light',
    specs: [{ tag: 'ss-text-block', attrs: { text: evil } }],
  });
  await expect(page.locator('ss-text-block p')).toHaveText(evil);
  expect(await page.locator('ss-text-block img, ss-text-block script').count()).toBe(0);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.name)).toBe('');
});
