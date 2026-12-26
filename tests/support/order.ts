/**
 * Two page-level recorders for the structure specs (dom-order.spec.ts), installed before the first goto.
 *   watchOrder     at every shaped screen and every open dialog, does the DOM order match the visual order (WCAG 1.3.2)?
 *                  Reads geometry and tag names only, never text.
 *   watchOriginal  after arm(), does anything write to the page's own markup (architecture §4.3, B:AR-05)? The engine may add
 *                  its own nodes beside the page's and set `hidden` on the page's <main>; it may not change, move or remove
 *                  anything that was there. The site's own widgets (the mode chooser `#shaped` and the assistant `#assistant`)
 *                  are the site's code and are left out; they are not the engine.
 */
import type { Page } from '@playwright/test';

export interface OrderSeen {
  where: string;
  units: number;
  problems: string[];
}

declare global {
  interface Window {
    __b18Order?: OrderSeen[];
    __b18Arm?: () => void;
    __b18Writes?: string[];
  }
}

/** Page-side: reading units in DOM order, then a check that each comes after the one before it. */
export async function watchOrder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__b18Order = [];
    const UNITS = 'h1,h2,h3,h4,p,label,legend,dt,dd,button,a[href],input:not([type=hidden]),select,textarea,summary,li';
    const TOLERANCE_PX = 2; // sub-pixel layout
    const visible = (el: Element): boolean => {
      if (el.closest('details:not([open])') && !el.closest('summary')) return false; // folded away: it has a box but is not drawn
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    function check(where: string, scope: Element): void {
      const all = [...scope.querySelectorAll(UNITS)].filter(visible);
      const leaves = all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
      const problems: string[] = [];
      for (let i = 1; i < leaves.length; i += 1) {
        const a = leaves[i - 1]?.getBoundingClientRect();
        const b = leaves[i]?.getBoundingClientRect();
        if (!a || !b) continue;
        const below = b.top >= a.bottom - TOLERANCE_PX; // the next unit starts under the last one
        const nextColumn = b.left >= a.right - TOLERANCE_PX; // or beside it, to the right: a label and its control stacked, in columns (left to right)
        const sameRowToTheRight = b.top < a.bottom - TOLERANCE_PX && b.bottom > a.top + TOLERANCE_PX && b.left >= a.left - TOLERANCE_PX; // overlapping rows
        if (!below && !nextColumn && !sameRowToTheRight) problems.push(`unit ${i + 1} <${leaves[i]?.tagName.toLowerCase()}> follows unit ${i} <${leaves[i - 1]?.tagName.toLowerCase()}> in the DOM but is drawn before it`);
      }
      window.__b18Order?.push({ where, units: leaves.length, problems });
    }
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver((records) => {
        const root = document.querySelector('#ss-root');
        for (const record of records) {
          const dialog = record.target instanceof Element ? record.target.closest('dialog') : null;
          if (record.type === 'attributes' && dialog?.hasAttribute('open')) check(`dialog: ${dialog.querySelector('h1,h2,h3')?.textContent?.trim() ?? ''}`, dialog);
          else if (record.type === 'childList' && root && record.target === root && root.childElementCount > 0) check(`screen: ${root.querySelector('h1')?.textContent?.trim() ?? ''}`, root);
        }
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    });
  });
}
export const readOrder = (page: Page): Promise<OrderSeen[]> => page.evaluate(() => window.__b18Order ?? []);

/** Page-side: start recording writes to what was on the page when arm() ran. */
export async function watchOriginal(page: Page): Promise<{ arm(): Promise<void>; writes(): Promise<string[]> }> {
  await page.addInitScript(() => {
    window.__b18Writes = [];
    let existing: WeakSet<Node> | null = null;
    const SITE_OWN = '#shaped, #assistant';
    const name = (n: Node): string => (n instanceof Element ? `<${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}>` : '#text');
    window.__b18Arm = () => {
      const seen = new WeakSet<Node>();
      const walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
      for (let n: Node | null = walker.currentNode; n; n = walker.nextNode()) seen.add(n);
      existing = seen;
    };
    new MutationObserver((records) => {
      if (!existing) return;
      for (const r of records) {
        const target = r.target;
        if (!existing.has(target)) continue; // a node the engine made itself
        const el = target instanceof Element ? target : target.parentElement;
        if (el?.closest(SITE_OWN)) continue;
        if (r.type === 'attributes' && r.attributeName === 'hidden' && target instanceof Element && target.id === 'main') continue; // the one allowed write
        // The page carries the mode's look (docs/architecture.md "The page carries the mode's look", T-721, B-089): five things on <html>, no profile value.
        if (r.type === 'attributes' && target === document.documentElement) {
          if (r.attributeName === 'data-ss-mode' || r.attributeName === 'data-ss-motion' || r.attributeName === 'data-ss-theme') continue;
          const declared = (document.documentElement.getAttribute('style') ?? '').split(';').map((d) => d.split(':')[0]?.trim() ?? '').filter((d) => d !== '');
          if (r.attributeName === 'style' && declared.every((d) => d === '--ss-target' || d === '--ss-text-scale')) continue;
        }
        // The header slot is where the visitor's control strip is mounted (docs/design-doc.md "As built on the original pages", technical-doc.md installControlSurface): the site made it for that.
        if (el?.closest('#ss-header-slot')) continue;
        // The site's own glue points the skip link at the shaped screen while it shows (sites/hotel/js/shaped.js): the site, not the engine.
        if (r.type === 'attributes' && r.attributeName === 'href' && target instanceof Element && target.matches('a.skip')) continue;
        // The page's title and language follow the screen and are put back when the screens stop (WCAG 2.4.2, 3.1.1: packages/core/src/dom/lang-title.ts captureMeta, setPageMeta, restoreMeta).
        if (el?.closest('title') || (r.type === 'attributes' && r.attributeName === 'lang' && target === document.documentElement)) continue;
        if (r.type === 'childList' && ![...r.removedNodes].some((n) => existing?.has(n))) {
          // Nodes the engine made (the render root, the alert region, the audit frame) coming and going next to the page's own are
          // not a write to what was there, unless they went inside the page's <main>.
          if (!(target instanceof Element && target.closest('#main'))) continue;
        }
        window.__b18Writes?.push(`${r.type}${r.attributeName ? ` ${r.attributeName}` : ''} on ${name(target)}${r.removedNodes.length ? ` (removed ${r.removedNodes.length})` : ''}${r.addedNodes.length ? ` (added ${r.addedNodes.length})` : ''}`);
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  return {
    arm: () => page.evaluate(() => window.__b18Arm?.()),
    writes: () => page.evaluate(() => window.__b18Writes ?? []),
  };
}
