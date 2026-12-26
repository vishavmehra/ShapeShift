/**
 * T-402 / WCAG 1.3.2: on one screen, the order of the controls in the page is the order they are drawn in. Two controls in a row
 * go left to right (this fixture is LTR); otherwise the next one is lower. Also: no CSS `order`, no reversed flex, which is how
 * a page and its screen drift apart. Runs in the page; `scope` is a CSS selector for the screen.
 */
import type { Page } from '@playwright/test';

export interface OrderReport {
  readonly count: number;
  readonly out: readonly string[];
  readonly moved: readonly string[];
}

const readOrder = (scope: string): OrderReport => {
  const root = document.querySelector(scope) as HTMLElement;
  const units = [...root.querySelectorAll<HTMLElement>('h1, button, input:not([type="hidden"]), select, textarea, summary')].filter((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  });
  const rows = units.map((el) => {
    const b = el.getBoundingClientRect();
    return { name: `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.textContent ?? el.getAttribute('name') ?? '').trim().slice(0, 24)}`, cx: b.left + b.width / 2, cy: b.top + b.height / 2, h: b.height };
  });
  const out: string[] = [];
  rows.forEach((b, i) => {
    const a = rows[i - 1];
    if (a === undefined) return;
    const below = b.cy > a.cy + 1;
    const sameRow = Math.abs(b.cy - a.cy) <= Math.max(a.h, b.h) / 2;
    if (!(below || (sameRow && b.cx > a.cx))) out.push(`"${b.name}" comes after "${a.name}" in the page but not on the screen`);
  });
  const moved = [...root.querySelectorAll<HTMLElement>('*')].filter((el) => {
    const cs = getComputedStyle(el);
    return (cs.order !== '0' && cs.order !== '') || cs.flexDirection.includes('reverse');
  }).map((el) => `${el.tagName.toLowerCase()} is reordered by CSS`);
  return { count: rows.length, out, moved };
};

export const orderOf = (page: Page, scope: string): Promise<OrderReport> => page.evaluate(readOrder, scope);
