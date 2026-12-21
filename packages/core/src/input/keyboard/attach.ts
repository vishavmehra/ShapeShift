// BROWSER ONLY. Puts the keyboard rules of decide.ts on the render root. Listeners are on the root, in
// the capture phase, so they see a key before the control does and go away with `detach`. Everything
// else (Tab, Enter, Space, arrows, Esc) stays native. Nothing here moves focus on a screen change:
// compile/commit moves it to the new h1 once per screen (flow.md §14, bugs AB-01); the digit jump
// only moves it between the options of the group the visitor is already in, as Tab would.
// preventDefault on a repeated Enter keydown stops the repeated click: proven in Playwright's
// Chromium, Firefox and WebKit (test/input/keyboard.pw.ts). VERIFY IN SAFARI: a real Safari does too.
import { CHOICE_GROUP, choiceOptions } from '../dom-targets';
import type { IntentBus } from '../intent-bus';
import { decideKey, type KeyFacts, type KeyScene } from './decide';

const ACTIVATOR =
  'button, [role="button"], a[href], summary, input[type="button"], input[type="submit"], input[type="radio"], input[type="checkbox"]';
const TEXT_ENTRY =
  'input:not([type="button"]):not([type="submit"]):not([type="radio"]):not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"])';

const within = (el: Element | null, selector: string): boolean => el?.closest(selector) != null;

const factsOf = (e: KeyboardEvent): KeyFacts => ({
  key: e.key,
  repeat: e.repeat,
  composing: e.isComposing,
  ctrl: e.ctrlKey,
  alt: e.altKey,
  meta: e.metaKey,
  shift: e.shiftKey,
});

const sceneOf = (el: Element | null): KeyScene => ({
  activator: within(el, ACTIVATOR),
  textEntry: within(el, TEXT_ENTRY),
  choiceGroup: within(el, CHOICE_GROUP),
});

/** Focus option n of the group `from` sits in. False when there is no such option. */
function jump(from: Element | null, n: number): boolean {
  const group = from?.closest(CHOICE_GROUP);
  const option = group == null ? undefined : choiceOptions(group)[n - 1];
  if (option === undefined) return false;
  option.focus();
  return true;
}

/** Returns a function that removes both listeners. */
export function attachKeyboard(root: HTMLElement, bus: Pick<IntentBus, 'note'>): () => void {
  const onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    const from = e.target as Element | null;
    const decision = decideKey(factsOf(e), sceneOf(from));
    if (decision.do === 'hold-off') e.preventDefault();
    else if (decision.do === 'note') bus.note('keyboard');
    else if (decision.do === 'jump' && jump(from, decision.n)) e.preventDefault();
  };
  // Touch, pen and mouse all arrive as a pointer; the flow's `touch` modality covers them.
  const onPointerDown = (): void => bus.note('touch');
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('pointerdown', onPointerDown, true);
  return () => {
    root.removeEventListener('keydown', onKeyDown, true);
    root.removeEventListener('pointerdown', onPointerDown, true);
  };
}
