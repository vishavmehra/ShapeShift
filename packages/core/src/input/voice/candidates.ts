// BROWSER ONLY. The controls of the shown screen as the voice matcher wants them (types.ts `Candidate`): the visible
// label, the intent the bus presses with, and what pressing leads to. Read from the DOM again for every utterance, so
// the list is always the screen the visitor is looking at. Reading order is document order, so "the second one" is
// the second option on the page. Only what `domTargets` can press is listed (option n, the primary, Back, "more"):
// anything else can never be the result of a match (PR-18).
//
// The DOM does not know what a press leads to. `commitOf` is the shell's answer for one control (from the flow
// graph's actions and their effect levels: `write` or `irreversible`), and it must say so for every control that
// starts one, because only a commit control makes the ladder insist on the runtime's dialog (D-34).
import { CHOICE_GROUP, choiceOptions } from '../dom-targets';
import type { Candidate, Commit } from './types';

export type CommitOf = (control: Element) => Commit | undefined;

/** The visible name of a control: an ss-button's `label`, a radio's <label>, else its text. */
function labelOf(el: Element): string {
  const own = el.getAttribute('label');
  if (own !== null) return own.trim();
  const labels = (el as { labels?: ArrayLike<{ textContent: string | null }> }).labels;
  return (labels?.[0]?.textContent ?? el.textContent ?? '').trim();
}

const enabled = (el: Element): boolean => !el.hasAttribute('disabled');

export function readCandidates(root: ParentNode, commitOf: CommitOf): Candidate[] {
  const out: Candidate[] = [];
  const add = (el: Element, intent: Candidate['intent']): void => {
    const label = labelOf(el);
    if (label === '' || el.closest('[data-ss-real-gesture]') !== null) return; // a partner window needs a real tap, never voice (B-02)
    const commit = commitOf(el);
    out.push({ label, intent, ...(commit === undefined ? {} : { commit }) });
  };
  const group = root.querySelector(CHOICE_GROUP);
  if (group !== null) choiceOptions(group).filter(enabled).forEach((el, i) => add(el, { kind: 'choose', n: i + 1 }));
  const named = (name: string): Element | null => root.querySelector(`ss-button[data-ss-action="${name}"]`);
  // The same pick as dom-targets.ts: the first action button that is not Back and not disabled.
  const primary = [...root.querySelectorAll('ss-button[data-ss-action]')].find((b) => b.getAttribute('data-ss-action') !== 'back' && enabled(b));
  if (primary !== undefined) add(primary, { kind: 'activate' });
  const more = named('next');
  if (more !== null && more !== primary && enabled(more)) add(more, { kind: 'more' });
  const back = named('back');
  if (back !== null && enabled(back)) add(back, { kind: 'back' });
  return out;
}
