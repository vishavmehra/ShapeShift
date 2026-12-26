/**
 * B-096 / T-249: the three date selects at 390 px. In lean they share one row. In large-simple and one-step the text
 * and the gap between targets are larger than the row can hold (the three cells ask for 6em, 10em and 6em plus two gaps, about 410 px at 18 px text), so
 * the year drops to a second row. That is allowed (SC 1.4.10 asks for no sideways scroll, not for one row) and this test
 * holds the line on what must stay true while it wraps: every select inside the field, none over another, each at least
 * the mode's target size tall, no horizontal scroll and no clipped text. Decided (coordinator, 2026-12-22): accept the wrap and keep the full
 * month names; shortened names would fit one row but cost clarity for the people these modes serve.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { EXPECTED, MODES, openFixture } from '../../packages/core/test/catalog/harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'When do you arrive?' } },
  { tag: 'ss-date', attrs: { label: 'Arrival date', name: 'checkIn', required: '' } },
];

for (const width of [320, 390]) {
  for (const mode of MODES) {
    test(`${mode} at ${width} px: the day, month and year selects stay inside the field, apart, target-sized, with no sideways scroll`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
      const m = await page.evaluate(() => {
        const rect = (e: Element) => {
          const r = e.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
          host: rect(document.querySelector('ss-date') as Element),
          selects: [...document.querySelectorAll('ss-date select')].map(rect),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      expect(m.selects).toHaveLength(3);
      for (const s of m.selects) {
        expect(s.left).toBeGreaterThanOrEqual(m.host.left - 0.5);
        expect(s.right).toBeLessThanOrEqual(m.host.right + 0.5);
        expect(s.height).toBeGreaterThanOrEqual(EXPECTED[mode].target - 0.5);
      }
      for (const [i, a] of m.selects.entries()) {
        for (const b of m.selects.slice(i + 1)) {
          const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          expect(apart, 'two selects overlap').toBe(true);
        }
      }
      expect(m.scrollWidth).toBeLessThanOrEqual(m.innerWidth);
    });
  }
}

test('lean at 390 px keeps the three selects on one row', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const tops = await page.evaluate(() => [...document.querySelectorAll('ss-date select')].map((s) => Math.round(s.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

for (const width of [320, 390]) {
  for (const mode of MODES) {
    test(`${mode} at ${width} px: no text in a select is clipped (the longest English and Hindi month names fit beside the arrow)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
      const clipped = await page.evaluate(() => {
        const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        const hindi = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat('hi-IN', { month: 'long' }).format(new Date(2027, m, 1)));
        const out: string[] = [];
        for (const select of document.querySelectorAll<HTMLSelectElement>('ss-date select')) {
          const style = getComputedStyle(select);
          ctx.font = style.font;
          const arrow = parseFloat(style.fontSize) * 1.5; // the native arrow and its gap, with a margin
          const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - arrow;
          const texts = [...[...select.options].map((o) => o.text), ...(select.name.endsWith('month') ? hindi : [])];
          for (const text of texts) if (ctx.measureText(text).width > room) out.push(`${select.name}: "${text}" needs ${Math.round(ctx.measureText(text).width)}px, room ${Math.round(room)}px`);
        }
        return out;
      });
      expect(clipped).toEqual([]);
    });
  }
}
