// "Why does this screen look like this?" (types/why.ts). A pure function of what the solver was
// given and what it returned, plus the preset: no model, no I/O, same input same report.
//
// Rounding (R6). The report shows no ability value finer than the screen already implies:
//   - pointer: the solver's own Fitts-slope bin (ability-bins.ts) reduced to three bands against
//     the preset default (bin 1): faster, typical, slower. The intercept `a` is not shown at all.
//   - time: the model's estimate in whole seconds, never below one.
//   - everything else is a number the visitor can see on the screen: target size, gap, chunk limit,
//     page count. Measured error rate is not shown; only whether it raised the floor.
// The rejected options are the nearest ones the solver did not take, each with the rule that
// stopped it, so a reader can check them against the stages in solver.ts.
import { TARGET_SIZES_PX } from '../config/thresholds';
import { isPresetId, presetDef } from '../steward/presets';
import type { LayoutWhy, PointerBand, PresetId, WhyRejection } from '../types';
import { DEFAULT_BIN, binAbility } from './ability-bins';
import { COMPONENT } from './nodes';
import type { SolveInput, SolverSpec, Solved } from './spec';

/** A unit conversion, not a tunable: the estimate is shown in whole seconds. */
const MS_PER_S = 1_000;

/** Splittable units: fields of a form, groups of a review, the one list of an empty choice; an info screen has none. */
const unitsOf = (s: SolverSpec): number =>
  s.kind === 'review' ? s.groups.length : s.kind === 'info' ? 0 : s.kind === 'empty' ? 1 : s.fields.length;

const bandOf = (bBin: number): PointerBand =>
  bBin < DEFAULT_BIN ? 'faster' : bBin > DEFAULT_BIN ? 'slower' : 'typical';

/** Stage 1 (target-size.ts): sizes below the floor are out; the others compete on cost. */
function targetRejections(px: number, floorPx: number): WhyRejection[] {
  const allowed = [floorPx, ...TARGET_SIZES_PX.filter((w) => w > floorPx)];
  const grown = px > floorPx;
  // Above the floor, the next smaller allowed size lost on cost; at it, the next smaller one is out of bounds.
  const smaller = grown ? allowed.filter((w) => w < px).at(-1) : TARGET_SIZES_PX.filter((w) => w < floorPx).at(-1);
  const larger = TARGET_SIZES_PX.find((w) => w > px);
  return [
    ...(smaller === undefined ? [] : [{ kind: 'target', px: smaller, reason: grown ? 'cost' : 'floor' } as const]),
    ...(larger === undefined ? [] : [{ kind: 'target', px: larger, reason: 'cost' } as const]),
  ];
}

/** Stage 2 (chunk.ts): the chunk limit is a hard budget; within it the cheapest cut wins. */
function pageRejections(units: number, pages: number, limit: number | null): WhyRejection[] {
  if (units < 2) return [];
  if (pages === 1) return [{ kind: 'pages', count: 2, reason: 'cost' }];
  return [{ kind: 'pages', count: 1, reason: limit !== null && !(units <= limit) ? 'limit' : 'cost' }];
}

/** Component choice (nodes.ts): the class prefers cards or a list; a plan that used the other says why. */
function choiceRejections({ derived, catalog }: SolveInput, solved: Solved): WhyRejection[] {
  const want = derived.structural.choice === 'cards' ? COMPONENT.cards : COMPONENT.list;
  const choices: readonly string[] = [COMPONENT.cards, COMPONENT.list];
  const strayed = solved.plans.some((p) => p.nodes.some((n) => choices.includes(n.c) && n.c !== want));
  if (!strayed) return [];
  // Cards that hide options need the counted disclosure too (I6).
  const missing = !catalog.components.has(want) || (want === COMPONENT.cards && !catalog.components.has(COMPONENT.more));
  return [{ kind: 'choice', component: want, reason: missing ? 'catalog' : 'invariant' }];
}

export function buildLayoutWhy(input: SolveInput, solved: Solved, preset?: PresetId): LayoutWhy {
  const { step, derived } = input;
  const px = solved.targetPx;
  const floorPx = derived.tokens.targetPx;
  const pages = solved.plans.length;
  const limit = derived.ability.chunkLimit;
  return {
    v: 1,
    step: step.step,
    ...(isPresetId(preset) ? { preset } : {}),
    classId: derived.classId,
    structural: derived.structural,
    chunkLimit: limit,
    pages,
    target: {
      px,
      floorPx,
      floorFrom: floorPx > presetDef(preset).targetPx ? 'raised' : 'preset',
      gapPx: derived.tokens.spacing,
      pointer: bandOf(binAbility(derived.ability).bBin),
    },
    estimateS: Math.max(1, Math.round(solved.cost / MS_PER_S)),
    rejected: [...targetRejections(px, floorPx), ...pageRejections(unitsOf(step), pages, limit), ...choiceRejections(input, solved)],
  };
}
