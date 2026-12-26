// Build-search parameters (config-and-thresholds.md section 9; section 11D puts them here, not in
// thresholds.ts). These tune the build, never what a visitor sees. Ranges are checked by `searchOptions`.
// The regression agents (AGENTS below; testing.md section 9) feed the fitness and the sweep report.
// The model-proposed mutation (LLM_MUTATION_P, prompts.md 6) is opt-in (`build --llm-proposals`) and off by default: a model only proposes,
// code (checkPlan, the audit) decides, and the proposals are recorded in attest/proposals.json so a rebuild replays them with no model call.
import { CLASS_TABLE } from '../../../core/src/derive/classes';
import type { ClassId, StructClass } from '../../../core/src/types';

export const SEARCH = {
  /** SEARCH_EVALS_PER_STEP: mutation attempts per step, spread over its archives (viewport x b-bin). */
  evalsPerStep: 2000,
  evalsRange: [500, 5000] as const,
  /** SEED: the default; every build records the seed it used, and `--seed` replaces it. */
  defaultSeed: 20270111,
  /** GRID_B_BINS: motor slope bins, as multiples of FITTS_B_DEFAULT_MS (core ability-bins.ts). */
  bBins: [1, 2, 3, 4] as const,
  /** GRID_K_BINS: chunk-limit bins, by the most units a page holds; null is no limit. */
  kBins: [1, 2, 3, null] as const,
  /** Elites kept per cell: the best first, the rest the fall-back when the browser audit rejects it. */
  rankedPerCell: 4,
  /** The cost model leaves out the h1 (one row) and a live hold's status and button (two rows): the fitness counts them. */
  headingRows: 1,
  holdRows: 2,
  /** LLM_MUTATION_P (prompts.md 6): the share of an archive's evaluations that are model proposals, when the opt-in flag is on. */
  llmMutationP: 0.05,
  /** How many times `audit` may replace plans the browser audit rejected. One per ranked elite is the most there is. */
  auditRounds: 4,
} as const;

/**
 * The capability-limited regression agents (testing.md section 9, glossary "Regression agent"). They are
 * deterministic code: a seeded draw table, no model and no clock. Their results say how much a layout costs
 * a modelled capability limit, never what a person would do (glossary: "Not a human outcome").
 * Dwell time and frame rate are core's DWELL_MS and HEAD_FPS_TARGET; the Fitts a and b are the bin's.
 */
export const AGENTS = {
  /** REGRESSION_SIGMA_PX (testing.md section 9): Gaussian click noise of the pointer and jitter of the head pointer, px. */
  sigmaPx: { min: 4, max: 24 },
  /** REGRESSION_K (testing.md section 9): facts the memory agent holds between screens (every whole value of the range). */
  memoryK: { min: 2, max: 5 },
  /** Sweep points across the sigma range (not in the docs: the grid is ours; 5 gives 4, 9, 14, 19, 24). */
  sigmaPoints: 5,
  /** Simulated runs per sweep point (not in the docs; 8 keeps the head pipeline simulation to about a minute; the same draws are reused by every layout, so layouts compare fairly). */
  trials: 8,
  /** Attempts per target before an agent gives up and the run counts as not completed (not in the docs). */
  triesPerTarget: 3,
  /**
   * The head pointer runs core's own pipeline (input/head/pipeline.ts: One Euro filter, magnet, dwell; its numbers come from
   * thresholds.ts), both axes, at HEAD_FPS_TARGET. `holdDwells`: an attempt at a target lasts this many dwell windows before the
   * agent re-aims (not in the docs).
   */
  head: { holdDwells: 2 },
  /** How much one ms of agent effort over the error-free time counts against a layout next to one ms of model cost. */
  fitnessWeight: 1,
  /**
   * The two baselines of the benchmark (audit.md N9): the original screen as one page, with no chunking, at a target
   * size. The AA page is WCAG 2.5.8's minimum (24 px; thresholds.ts MIN_TARGET_PX cites it). "Typical" is NOT in the
   * docs: 20 px is a labelled placeholder (NEW-8). While `typicalSourced` is false nothing public carries it: the
   * regression file leaves the typical page out, and the report never quotes a ratio against it.
   */
  baselines: { aaTargetPx: 24, typicalTargetPx: 20, typicalSourced: false },
} as const;

export type KBin = (typeof SEARCH.kBins)[number];

/**
 * The classes the solver can be asked for in P0: the scanning classes (C8, C9) are P1. Classes with the
 * same chunking and choice (C3, C5, C10; C6, C7) lay out identically and differ by `plan.class`, which
 * is part of the plan hash, so a layout is searched once and relabelled for each class of its group.
 */
export interface LayoutGroup {
  readonly structural: StructClass;
  /** The class the search evaluates; it is also the first of `classes`. */
  readonly lead: ClassId;
  readonly classes: readonly ClassId[];
  /** The chunk limit the group's presets use (derive: one 1, few 3, all none). */
  readonly limit: KBin;
}

const SEARCHED: readonly ClassId[] = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C10'];
const LIMIT = { one: 1, few: 3, all: null } as const;

export const LAYOUT_GROUPS: readonly LayoutGroup[] = (() => {
  const groups = new Map<string, { lead: ClassId; classes: ClassId[] }>();
  for (const id of SEARCHED) {
    const s = CLASS_TABLE[id];
    const key = `${s.chunking}/${s.choice}`;
    const g = groups.get(key);
    if (g) g.classes.push(id);
    else groups.set(key, { lead: id, classes: [id] });
  }
  return [...groups.values()].map((g) => {
    const structural = CLASS_TABLE[g.lead];
    return { structural, lead: g.lead, classes: g.classes, limit: LIMIT[structural.chunking] };
  });
})();
