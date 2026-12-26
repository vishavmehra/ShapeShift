// What a screen says out loud, taken from its ScreenPlan. Pure.
//
// The h1 first, then "Part n of m" when the step was split into pages (the same copy key the renderer uses for the
// line it draws under the h1), then the key facts in screen order: the paragraphs of text blocks, the question of a choice list,
// and a review's group names and lines (each line is its term, then its value, as two utterances so no joining
// words are invented here). Every string comes from `source`, which the shell backs with the same copy-key
// resolution that draws the screen (invariant I4): a model's wording is spoken only if it already passed the
// fidelity check to be shown, and nothing in this file writes a word of its own.
//
// Never spoken: a `$vault.` review line (the visitor's own name, email or phone: it is on screen for them to read,
// and keeping it out of the speech path means it can never reach an OS voice), and anything that does not resolve.
import type { CopyKey, PlanParams, ScreenNode, ScreenPlan, TextRef } from '../types';

/** The copy key of the "Part n of m" line (compile/render/index.ts draws it under the h1 with `page` and `count`). */
export const PART_KEY = 'screen.part' as CopyKey;

export interface SpokenOptions {
  /** The node's own `params`, which fill the placeholders of its copy keys. */
  readonly params?: PlanParams;
  /** Money formatting, as for a review's price and total lines. */
  readonly price?: boolean;
  /** Values the shell supplies by param name, for a key that is not filled from the plan (`page` and `count` of the part line). */
  readonly extra?: Readonly<Record<string, number>>;
}

export interface SpokenSource {
  /**
   * The text of a copy key or a bound data value, exactly as the screen shows it, as lines (a list of strings is
   * one line per item). An empty list for anything that does not resolve (the shell turns a thrown fault into that).
   */
  lines(ref: TextRef, options?: SpokenOptions): readonly string[];
}

export function planUtterances(plan: ScreenPlan, source: SpokenSource): readonly string[] {
  const out: string[] = [];
  const add = (ref: TextRef | undefined, options?: SpokenOptions): void => {
    if (ref === undefined) return;
    for (const line of source.lines(ref, options)) if (line.trim() !== '') out.push(line);
  };
  const withParams = (node: ScreenNode): SpokenOptions => (node.params === undefined ? {} : { params: node.params });

  const h1 = plan.nodes.find((node) => node.c === 'ss-heading' && node.level === 1);
  if (h1 !== undefined) add(h1.text, withParams(h1));
  if (plan.page !== undefined) add(PART_KEY, { extra: { page: plan.page.index + 1, count: plan.page.count } });

  for (const node of plan.nodes) {
    if (node.c === 'ss-text-block') add(node.text, withParams(node));
    else if (node.c === 'ss-choice-list') add(node.legend);
    else if (node.c === 'ss-review') {
      for (const group of node.groups ?? []) {
        add(group.label, withParams(node));
        for (const line of group.lines) {
          if (line.value.startsWith('$vault.')) continue; // the term alone would be a question with no answer
          add(line.term, withParams(node));
          add(line.value, { ...withParams(node), price: line.kind === 'price' || line.kind === 'total' });
        }
      }
    }
  }
  return out;
}
