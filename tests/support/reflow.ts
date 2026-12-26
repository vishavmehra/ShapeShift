/**
 * Measures each shaped screen and each open dialog while a booking is walked, so one run of the flow checks them all
 * (zoom.spec.ts: WCAG 1.4.4 resize text, 1.4.10 reflow). Installed before the first goto. Nothing is read but the geometry
 * of elements, never their text, and nothing is sent anywhere.
 *   sideways    the page scrolls sideways (the document is wider than the window)
 *   outside     an element of the screen lies beyond the left or right edge of the window
 *   clipped     an element cuts off part of its own content (overflow hidden or clip while the content is larger)
 *   fonts       the computed size of the h1 and of the first button, in px, to prove the text follows the root size
 * `textScale` is the "resize text" setting: the root font size as a percentage (browsers apply it to the default size, which rem follows).
 */
import type { Page } from '@playwright/test';

export interface Seen {
  /** "screen: <h1>" or "dialog: <heading>". */
  where: string;
  sideways: boolean;
  outside: string[];
  clipped: string[];
  h1Px: number;
  buttonPx: number;
}

declare global {
  interface Window {
    __b18Reflow?: Seen[];
  }
}

export async function watchReflow(page: Page, textScale = 100): Promise<void> {
  await page.addInitScript((scale) => {
    window.__b18Reflow = [];
    const SKIP = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'OPTION']); // a field scrolls its own value; that is not clipped content
    const tag = (el: Element): string => `${el.tagName.toLowerCase()}${el.classList.length > 0 ? `.${[...el.classList].join('.')}` : ''}`;
    function measure(where: string, scope: Element): void {
      const wide = document.documentElement.clientWidth;
      const outside: string[] = [];
      const clipped: string[] = [];
      for (const el of scope.querySelectorAll('*')) {
        if (SKIP.has(el.tagName)) continue;
        if (el.closest('details:not([open])') && !el.closest('summary')) continue; // folded away: it has a box but is not drawn
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue; // no area: visually hidden text, an empty live region
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (r.right > wide + 1 || r.left < -1) outside.push(tag(el));
        // hidden or clip cuts content off; auto and scroll keep it reachable
        const hidesX = ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
        const hidesY = ['hidden', 'clip'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
        if (hidesX || hidesY) clipped.push(tag(el));
      }
      const h1 = scope.querySelector('h1, h2');
      const button = scope.querySelector('button');
      window.__b18Reflow?.push({
        where,
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        outside: [...new Set(outside)],
        clipped: [...new Set(clipped)],
        h1Px: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
        buttonPx: button ? parseFloat(getComputedStyle(button).fontSize) : 0,
      });
    }
    // The site's own header stays on screen above the shaped screens: it must reflow too.
    window.addEventListener('load', () => {
      const header = document.querySelector('header');
      if (header) measure('page header', header);
    });
    document.addEventListener('DOMContentLoaded', () => {
      if (scale !== 100) {
        // What the browser's text-size setting does: the root font size, which every rem follows.
        const style = document.createElement('style');
        style.textContent = `html { font-size: ${scale}% !important; }`;
        document.head.append(style);
      }
      new MutationObserver((records) => {
        const root = document.querySelector('#ss-root');
        for (const record of records) {
          const target = record.target;
          const dialog = target instanceof Element ? target.closest('dialog') : null;
          if (dialog?.hasAttribute('open') && record.type === 'attributes') {
            measure(`dialog: ${dialog.querySelector('h1, h2, h3')?.textContent?.trim() ?? ''}`, dialog);
          } else if (root && record.type === 'childList' && target === root && root.childElementCount > 0) {
            measure(`screen: ${root.querySelector('h1')?.textContent?.trim() ?? ''}`, root);
          }
        }
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    });
  }, textScale);
}

export const readReflow = (page: Page): Promise<Seen[]> => page.evaluate(() => window.__b18Reflow ?? []);

/** One line per problem, for a failure message: where, and what. */
export function problemsIn(seen: readonly Seen[]): string[] {
  return seen.flatMap((s) => [
    ...(s.sideways ? [`${s.where}: the page scrolls sideways`] : []),
    ...s.outside.map((t) => `${s.where}: ${t} lies beyond the window's edge`),
    ...s.clipped.map((t) => `${s.where}: ${t} hides part of its content`),
  ]);
}
