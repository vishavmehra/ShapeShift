/**
 * The "screen plan" of what is shown, as text. The ScreenPlan itself is not reachable from the page (the shell hands it
 * to the renderer and keeps nothing), but the renderer turns each plan node into one `ss-*` element whose attributes ARE the
 * node's props and whose `items` property is the node's choice list. So this walks the shown screen, node by node, and
 * writes: the element name, its attributes in name order, its items, and for a leaf node the words it shows (labels, hints,
 * prices, options). Nothing here is a layout measurement except one fact that matters at a narrow width: whether the page
 * scrolls sideways. Run inside the page: a single evaluate, so a screen swap cannot split it.
 */
import type { Page } from '@playwright/test';

export const projectScreen = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const screen = document.querySelector('[data-ss-screen]');
    if (!screen) return 'no shaped screen';
    const words = (el: Element): string => ((el as HTMLElement).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const out: string[] = [];
    // A component numbers its ids by how many of its kind the page made before (ss-choice-cards-4-0): not part of the plan.
    const plain = (value: string): string => value.replace(/(ss-[a-z-]+)-\d+/g, '$1-N');
    const attrs = (el: Element): string =>
      Array.from(el.attributes)
        .map((a) => `${a.name}="${plain(a.value)}"`)
        .sort()
        .join(' ');
    out.push(`screen ${attrs(screen)} overflow-x=${document.documentElement.scrollWidth > window.innerWidth ? 'yes' : 'no'}`);
    const walk = (el: Element, depth: number): void => {
      for (const child of Array.from(el.children)) {
        if (child.tagName.startsWith('SS-')) {
          const tag = child.tagName.toLowerCase();
          const items = (child as { items?: unknown }).items;
          const hasNode = child.querySelector('*') !== null && Array.from(child.querySelectorAll('*')).some((d) => d.tagName.startsWith('SS-'));
          out.push(`${'  '.repeat(depth)}${tag} ${attrs(child)}${Array.isArray(items) ? ` items=${plain(JSON.stringify(items))}` : ''}${hasNode ? '' : ` | ${words(child)}`}`);
          walk(child, depth + 1);
        } else {
          walk(child, depth);
        }
      }
    };
    walk(screen, 1);
    return out.join('\n');
  });
