// The skeleton (performance.md 4.2 "Show skeleton with heading within 150 ms", 6 "Live layout incl. audit"; PF-03). A screen that is solved and audited
// live can take a second or more (the first audit loads axe). While it does, the visitor sees the screen it will become instead of a stale or empty page:
// the heading of the new screen, and a block that keeps the height of what was on show, so nothing jumps when the real screen arrives (CLS).
//   - It appears only when the screen is not there after SKELETON_AFTER_MS, so a screen from a signed record (a few ms) never flashes one.
//   - It is `aria-hidden` and takes no focus: the new h1 takes focus once, when the screen commits (flow.md §14), so nothing is announced twice.
//   - It sits beside the render root and never inside it, so the committer's swap and its put-back on a rejected screen are untouched.
//   - It has no motion (prefers-reduced-motion needs nothing), no model and no text of its own: the heading is the plan's own h1, resolved from copy (R4).
// BROWSER ONLY apart from `skeletonHeading`. VERIFY IN BROWSER: `Element.before` and `getBoundingClientRect` behave as written in all three engines.
import { keyOf } from '../compile/render/nodes';
import { SKELETON_AFTER_MS } from '../config/thresholds';
import type { ScreenPlan } from '../types';

/**
 * The words of the plan's own h1 (`io.text`, the same copy the real screen uses), or '' when it has none, takes a value only the screen knows, or the key is missing:
 * a skeleton without a heading is still a skeleton.
 */
export function skeletonHeading(plan: ScreenPlan, text: (key: string) => string | undefined): string {
  const node = plan.nodes.find((n) => n.c === 'ss-heading' && n.level === 1);
  if (node === undefined) return '';
  try {
    return text(keyOf(node.text)) ?? '';
  } catch {
    return '';
  }
}

export interface SkeletonDeps {
  readonly doc: Pick<Document, 'createElement'>;
  /** `<main id="ss-root">`: the skeleton is put just before it. */
  readonly root: HTMLElement;
  /** The page's own `<main>`: what is on show until the first shaped screen commits. */
  readonly original: HTMLElement;
}

export interface Skeleton {
  /**
   * A screen starts to be built. Returns what to call when it ends: `committed` (the new screen is in the page), `current` (no newer screen and
   * no "show original" has happened since this one started). A screen that did not commit while still current puts back what was on show.
   */
  begin(heading: string): (committed: boolean, current: boolean) => void;
  /** Show original or a stop: drop the skeleton and give nothing back (the caller shows the page it wants). */
  cancel(): void;
}

export function createSkeleton(d: SkeletonDeps): Skeleton {
  let owners = 0;
  let node: HTMLElement | null = null;
  /** The element the skeleton took the place of. */
  let covered: HTMLElement | null = null;
  let words = '';

  const drop = (restore: boolean): void => {
    node?.remove();
    node = null;
    if (restore && covered !== null) covered.hidden = false;
    covered = null;
  };

  const show = (): void => {
    if (node !== null) return;
    const visible = d.root.hidden ? d.original : d.root;
    const box = d.doc.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.setAttribute('data-ss-skeleton', '');
    const style = (name: string, value: string): void => box.style.setProperty(name, value);
    style('box-sizing', 'border-box');
    style('display', 'flex');
    style('flex-direction', 'column');
    style('gap', 'var(--ss-gap, 1em)');
    style('padding', 'var(--ss-gap, 1em)');
    style('border', 'var(--ss-border-width, 1px) solid var(--ss-border, GrayText)');
    style('color', 'var(--ss-fg, CanvasText)');
    style('min-block-size', `${Math.round(visible.getBoundingClientRect().height)}px`); // the height of what it replaces: the real screen arrives without a jump
    const heading = d.doc.createElement('div');
    heading.textContent = words;
    heading.style.setProperty('font-size', '1.5em');
    heading.style.setProperty('font-weight', '700');
    const fill = d.doc.createElement('div');
    fill.style.setProperty('flex', '1');
    fill.style.setProperty('background', 'var(--ss-border, GrayText)');
    fill.style.setProperty('opacity', '0.25');
    box.append(heading, fill);
    d.root.before(box);
    visible.hidden = true;
    node = box;
    covered = visible;
  };

  return {
    begin(heading) {
      owners += 1;
      words = heading;
      const timer = setTimeout(show, SKELETON_AFTER_MS);
      return (committed, current) => {
        clearTimeout(timer);
        owners -= 1;
        if (committed) drop(false); // the new screen replaced everything: nothing to give back
        else if (owners === 0) drop(current); // nobody is building any more: the screen that was on show comes back, unless the page was changed meanwhile
      };
    },
    cancel() {
      drop(false);
    },
  };
}
