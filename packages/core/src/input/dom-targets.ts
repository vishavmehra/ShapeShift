// BROWSER ONLY. `Targets` (intent-bus.ts) read from the shown screen's DOM. A target is pressed by
// clicking the real control, so the catalog's own events become the Tap exactly as for a pointer
// (shell/intents.ts) and the one check in the bus applies to it. Nothing here moves focus: focus
// moves only when a screen is committed (compile/commit.ts, bugs AB-01) or when the visitor does it.
// Attribute contract: the renderer puts `data-ss-action="<name>"` on `ss-button` and
// `data-ss-field` on a choice list (compile/render/nodes.ts).
import type { Press, Targets } from './intent-bus';

/** The two catalog components that offer a choice. */
export const CHOICE_GROUP = 'ss-choice-cards, ss-choice-list';

// An option is an `ss-button` (ss-choice-cards, ss-choice-list immediate) or a radio (ss-choice-list);
// "More" is a separate `ss-more-details` node in the plan, never inside a group. Proven for the real
// catalog in Chromium, Firefox and WebKit by test/input/keyboard.pw.ts.
const OPTION = 'ss-button, input[type="radio"]';
const CONTROL = 'ss-button, button, input[type="radio"]';

/** The options of one choice group in reading order. */
export function choiceOptions(group: Element): HTMLElement[] {
  return [...group.querySelectorAll<HTMLElement>(OPTION)];
}

const pressOf = (el: HTMLElement | null | undefined): Press | undefined => (el ? () => el.click() : undefined);

export function domTargets(root: HTMLElement): Targets {
  const named = (name: string): HTMLElement | null =>
    root.querySelector<HTMLElement>(`ss-button[data-ss-action="${name}"]`);
  /** The screen's primary button: the first action button that is not Back and not disabled. */
  const primary = (): HTMLElement | null => {
    for (const b of root.querySelectorAll<HTMLElement>('ss-button[data-ss-action]')) {
      if (b.getAttribute('data-ss-action') !== 'back' && !b.hasAttribute('disabled')) return b;
    }
    return null;
  };
  const focused = (): HTMLElement | null => {
    const active = root.ownerDocument.activeElement;
    return active !== null && root.contains(active) ? active.closest<HTMLElement>(CONTROL) : null;
  };
  return {
    activate: () => pressOf(focused() ?? primary()),
    back: () => pressOf(named('back')),
    more: () => pressOf(named('next')),
    choice: (n) => {
      const group = root.querySelector(CHOICE_GROUP);
      return pressOf(group === null ? undefined : choiceOptions(group)[n - 1]);
    },
  };
}
