// The owner's accessibility-debt figures (audit.md 6B.1 F10, design-doc 17): how many screens the task takes in each
// mode and how many words each screen carries. Both are counted from the shipped plans of the first reference
// viewport and the site's copy, never measured on people. PURE.
//   - the task is the flow's own path: the first step, then each step's `next`;
//   - a screen is a plan of that path in that mode's base build (a split step is several screens; a step the mode folds
//     into another page, a merged run's later steps included, or a read, a write or a confirmation, has no screen of its own);
//   - the words are the fixed text of the plan: every copy key its nodes name, in the mode's wording (plain variants for
//     the simple modes), a placeholder counting as one word. A card or a row template counts once, whatever the data.
import { allKeys } from '../../core/src/compile/plan-walk';
import { MODE_PLAIN } from '../../core/src/shell/modes';
import type { Mode } from '../../core/src/shell/modes';
import { mapTokens } from '../../core/src/text/placeholders';
import { entryFor } from '../../core/src/text/resolve';
import type { CopyTable, FlowGraph, FlowStep, ScreenPlan } from '../../core/src/types';
import type { BuildSet } from './build';
import { MODES, REFERENCE_VIEWPORTS } from './config';
import type { PlansFile } from './plans-file';

export interface ModeDebt {
  readonly mode: string;
  /** Screens along the task. */
  readonly screens: number;
  /** Words on the screen with the most, and the step it belongs to. */
  readonly mostWords: number;
  readonly mostStep: string;
  /** Mean words per screen, one decimal. */
  readonly meanWords: number;
}

/** The steps of the task in order: the first step, then `next` until a step has none or the path loops. */
export function taskPath(graph: FlowGraph): readonly FlowStep[] {
  const byId = new Map(graph.steps.map((s) => [s.id as string, s] as const));
  const path: FlowStep[] = [];
  for (let at = graph.steps[0]; at !== undefined && !path.includes(at); at = 'next' in at && at.next !== undefined ? byId.get(at.next as string) : undefined) path.push(at);
  return path;
}

const wordsIn = (text: string): number => mapTokens(text, () => 'x').split(/\s+/).filter((w) => w !== '').length;

/** The fixed words of one plan, in the wording of a mode. */
export function planWords(plan: ScreenPlan, table: CopyTable, plain: boolean): number {
  let words = 0;
  for (const node of plan.nodes) {
    for (const key of allKeys(node)) {
      const entry = entryFor(table, key, plain);
      if (entry !== undefined) words += wordsIn(entry.text);
    }
  }
  return words;
}

/**
 * Does the step START a screen the visitor is given in this mode? A step that a merged run or the lean room page folds into
 * another screen does not (the shell's `counted`).
 */
export type Counted = (mode: Mode, step: string) => boolean;

export function debtOf(graph: FlowGraph, table: CopyTable, set: BuildSet, plans: PlansFile, counted: Counted = () => true): readonly ModeDebt[] {
  const viewport = REFERENCE_VIEWPORTS[0];
  if (viewport === undefined) return [];
  const path = taskPath(graph);
  return MODES.flatMap((mode) => {
    const label = `${mode}@${viewport.width}x${viewport.height}`;
    const screens = path.filter((step) => counted(mode, step.id as string)).flatMap((step) =>
      set.plans
        .filter((p) => p.step === (step.id as string) && p.for.includes(label))
        .flatMap((p) => {
          const plan = plans.plans[p.planHash];
          return plan === undefined ? [] : [{ step: step.id as string, words: planWords(plan, table, MODE_PLAIN[mode]) }];
        }),
    );
    if (screens.length === 0) return [];
    const most = screens.reduce((a, b) => (b.words > a.words ? b : a));
    const total = screens.reduce((n, s) => n + s.words, 0);
    return [{ mode, screens: screens.length, mostWords: most.words, mostStep: most.step, meanWords: Math.round((total / screens.length) * 10) / 10 }];
  });
}
