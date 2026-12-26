// The lines and controls the screen shell adds around a plan, on the shell's say-so and never the model's:
// "Step n of m" (ss-progress), Undo while a reversible write stands (ss-undo), and the Help footer that holds
// "Ask someone I trust" (ss-help, ss-trust; WCAG 3.2.6: the same place on every screen). Each is a catalog
// element whose words are copy keys; the audit sees them with the rest of the tree (I5).
import { entryFor } from '../../text/resolve';
import type { CopyKey, ScreenNode, ScreenPlan } from '../../types';
import { isBindingPath, isVaultPath } from '../plan-walk';
import type { BuildCtx } from './nodes';
import { keyOf, UNSURE_REASON_ID } from './nodes';
import { el } from './tree';
import type { Tree } from './tree';
import { fault } from './values';

export interface Chrome {
  /** "Step n of m"; from `stepProgress`. Absent: no line (lean mode, a result, a teach-back screen). */
  readonly progress?: { readonly n: number; readonly m: number };
  /** Draw the Help footer with "Ask someone I trust". */
  readonly help?: boolean;
  /** A reversible write stands and the flow allows its undo now. `label`'s `boundTo` must be `action`. */
  readonly undo?: { readonly label: CopyKey; readonly action: string };
  /**
   * The action whose outcome is unknown after "We could not check" (S-13, B-129). Its button is drawn disabled with the reason, and a
   * "Check again" button follows. The flow already refuses the action (R3); this stops the screen from offering a button that does nothing.
   */
  readonly unsure?: string;
  /**
   * Every page of this step, in order, when its review is split over several pages (one-step, large-simple). "Ask someone I trust" then
   * holds the whole review on every page, not just the lines on the page in view. The page being drawn must be one of them. Absent: the
   * summary is this page only (S-53).
   */
  readonly summary?: readonly ScreenPlan[];
}

/** The tap the "Check again" button sends: `$flow.check_again`. Not a graph action: the shell reads again, it never writes (R3). */
export const CHECK_AGAIN = 'check_again';

const k = (name: string): CopyKey => name as CopyKey;

export function progressTree(chrome: Chrome, c: BuildCtx): Tree | null {
  const p = chrome.progress;
  if (p === undefined) return null;
  return el('ss-progress', { text: c.texts.key(k('screen.progress'), { extra: { n: p.n, m: p.m } }), 'data-ss-n': String(p.n), 'data-ss-m': String(p.m) });
}

/** Why the paused button does nothing, and the way forward: one more look, reads only. After the screen's own controls (S-13, B-129). */
export function unsureTrees(chrome: Chrome, c: BuildCtx): Tree[] {
  if (chrome.unsure === undefined) return [];
  return [
    el('ss-text-block', { text: c.texts.key(k('reconcile.book.reason')), id: UNSURE_REASON_ID }),
    el('ss-button', { label: c.texts.key(k('reconcile.again.label')), variant: 'secondary', 'data-ss-action': CHECK_AGAIN }),
  ];
}

/** I7 for a control the shell adds: the label must belong to the action it fires, or nothing is drawn. */
export function undoTree(chrome: Chrome, c: BuildCtx): Tree | null {
  const u = chrome.undo;
  if (u === undefined) return null;
  if (entryFor(c.env.copy, u.label, c.env.plain === true)?.boundTo !== u.action) return fault('undo label belongs to a different action');
  return el('ss-undo', { label: c.texts.key(u.label), action: u.action });
}

/**
 * What the visitor may hand to someone they trust (S-53): the title of this screen, then the review lines
 * of every page in `pages` (this page alone when the review is not split), in the words already on screen.
 * A personal (`$vault`) line is left out, so no name, email or phone goes out (R6); the needs profile and
 * the preset are never in a plan, so they cannot be here.
 */
export function summaryOf(plan: ScreenPlan, c: BuildCtx, pages: readonly ScreenPlan[] = [plan]): string {
  const t = c.texts;
  const join = t.key(k('peer.join.field'));
  const lines: string[] = [t.key(k('trust.intro'))];
  for (const node of plan.nodes) if (node.c === 'ss-heading' && node.level === 1) lines.push(t.key(keyOf(node.text), { params: node.params }));
  for (const page of pages) for (const node of page.nodes) lines.push(...reviewLinesOf(node, c, join));
  return lines.join('\n');
}

function reviewLinesOf(node: ScreenNode, c: BuildCtx, join: string): string[] {
  const opts = { params: node.params };
  if (node.c !== 'ss-review') return [];
  return (node.groups ?? []).flatMap((g) =>
    g.lines.flatMap((l) => {
      if (isVaultPath(l.value)) return [];
      const term = c.texts.key(l.term, opts);
      const price = l.kind === 'price' || l.kind === 'total';
      const values = isBindingPath(l.value) ? c.texts.boundLines(l.value, {}, price) : [c.texts.key(l.value, opts)];
      return values.map((v) => `${term}${join}${v}`);
    }),
  );
}

export function helpTree(chrome: Chrome, plan: ScreenPlan, c: BuildCtx): Tree | null {
  if (chrome.help !== true) return null;
  const share = el(
    'ss-trust',
    { label: c.texts.key(k('trust.button')), 'copy-label': c.texts.key(k('trust.copy')), 'area-label': c.texts.key(k('trust.area')), copied: c.texts.key(k('trust.copied')) },
    { props: { summary: summaryOf(plan, c, chrome.summary) } },
  );
  return el('ss-help', { label: c.texts.key(k('help.label')), text: c.texts.key(k('help.text')) }, { children: [share] });
}
