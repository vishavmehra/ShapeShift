// A layout as the search sees it: which component shows choices (cards or list) and where the step's
// units (fields, or review groups) are cut into pages. `assemble` builds the plans for one genome the way
// core's `solve` does after it has chosen its cuts, from core's own pieces (`bodyOf`, the node builders):
// the same step spec, catalog and hold in, plans of the same shape out. `solverGenome` takes the cuts from
// core's `chooseChunks` with the parameters `solve` uses, and `seedMatches` proves the two agree, so a
// drift in core's assembly stops the build instead of shipping a plan no visitor would be given.
// Nothing here writes text: every string in a plan is a copy key or a binding from the spec (I4).
import { bodyOf } from '../../../core/src/layout/body';
import { binAbility } from '../../../core/src/layout/ability-bins';
import { chooseChunks } from '../../../core/src/layout/chunk';
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { buttonNode, headingNode, holdNodes, secondaryNode } from '../../../core/src/layout/nodes';
import { solve } from '../../../core/src/layout/solver';
import type { CatalogView, HoldSpec, ScreenSpec } from '../../../core/src/layout/spec';
import { chooseTargetPx } from '../../../core/src/layout/target-size';
import type { ClassId, Derived, ScreenNode, ScreenPlan, StructClass } from '../../../core/src/types';
import { SEARCH } from './config';
import type { KBin } from './config';

export type Choice = StructClass['choice'];

export interface Genome {
  readonly choice: Choice;
  /** Units on each page, in order; they add up to the step's unit count (`[0]` for a step with none). */
  readonly sizes: readonly number[];
}

/** What stays fixed while one step's layouts are searched. */
export interface Kit {
  readonly spec: ScreenSpec;
  readonly catalog: CatalogView;
  readonly hold?: HoldSpec;
}

export interface Assembled {
  readonly plans: readonly ScreenPlan[];
  readonly metrics: readonly FieldMetric[];
}

export const genomeKey = (g: Genome): string => `${g.choice}:${g.sizes.join(',')}`;

/** The plans of a genome for the visitor's class, or undefined when the genome does not fit the step. */
export function assemble(kit: Kit, g: Genome, structural: StructClass, classId: ClassId): Assembled | undefined {
  const got = bodyOf(kit.spec, { ...structural, choice: g.choice }, kit.catalog);
  if (!got.ok) return undefined;
  const { body } = got;
  const units = body.metrics.length;
  if (g.sizes.reduce((s, n) => s + n, 0) !== units || g.sizes.some((n) => n < 0 || (n === 0 && units > 0))) return undefined;
  const secondary = kit.spec.secondary ?? [];
  const plans: ScreenPlan[] = [];
  let at = 0;
  g.sizes.forEach((size, i) => {
    const isLast = i === g.sizes.length - 1;
    const primary = isLast ? ('submit' in kit.spec ? kit.spec.submit : undefined) : 'advance' in kit.spec ? kit.spec.advance : undefined;
    const nodes: ScreenNode[] = [headingNode(kit.spec), ...(kit.hold ? holdNodes(kit.hold) : []), ...body.slice(at, at + size)];
    if (isLast) nodes.push(...body.last.nodes);
    if (primary !== undefined) nodes.push(buttonNode(primary));
    nodes.push(...secondary.map(secondaryNode));
    at += size;
    plans.push({
      v: 2,
      catalog: kit.catalog.version,
      step: kit.spec.step,
      class: classId,
      nodes,
      moreDetails: isLast ? [...body.last.moreDetails] : [],
      ...(g.sizes.length > 1 ? { page: { index: i, count: g.sizes.length } } : {}),
      source: 'live',
    });
  });
  return { plans, metrics: body.metrics };
}

/** The parameters `solve` costs a step with for this visitor (core solver.ts, stage 1 and the chunk parameters). */
export function costParams(kit: Kit, derived: Derived, viewportHeightPx: number): ChunkParams {
  const { a, b } = binAbility(derived.ability);
  return {
    a,
    b,
    widthPx: chooseTargetPx(b, derived.tokens.targetPx, derived.tokens.spacing, viewportHeightPx),
    gapPx: derived.tokens.spacing,
    viewportPx: viewportHeightPx,
    limit: derived.ability.chunkLimit,
    extraRows: (kit.spec.secondary ?? []).length,
  };
}

/** The genome the solver itself picks for this visitor, with the plans `solve` returned for it. */
export function solverGenome(kit: Kit, derived: Derived, viewportHeightPx: number): { genome: Genome; solved: readonly ScreenPlan[] } | undefined {
  const got = solve({ step: kit.spec, derived, catalog: kit.catalog, viewportHeightPx, ...(kit.hold ? { hold: kit.hold } : {}) });
  const body = bodyOf(kit.spec, derived.structural, kit.catalog);
  if (!got.ok || !body.ok) return undefined;
  return {
    genome: { choice: derived.structural.choice, sizes: chooseChunks(body.body.metrics, costParams(kit, derived, viewportHeightPx)).sizes },
    solved: got.value.plans,
  };
}

/** True when assembling the solver's own cuts gives exactly the plans `solve` gave. */
export function seedMatches(kit: Kit, derived: Derived, seed: { genome: Genome; solved: readonly ScreenPlan[] }): boolean {
  const built = assemble(kit, seed.genome, derived.structural, derived.classId);
  return built !== undefined && JSON.stringify(built.plans) === JSON.stringify(seed.solved);
}

/** The smallest chunk-limit bin that holds the genome's fullest page. */
export const kBinOf = (g: Genome): KBin => SEARCH.kBins.find((k) => k === null || Math.max(...g.sizes) <= k) ?? null;
