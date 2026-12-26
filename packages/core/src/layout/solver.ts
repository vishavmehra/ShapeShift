// Layout solver (technical-doc §5.3). Pure, deterministic and string-free: same input, same plans.
// Stage 1 picks the tap-target size from the visitor's Fitts slope (target-size.ts); stage 2 cuts
// the fields into screens under the chunk limit (chunk.ts). No random choice exists anywhere, so
// no seed is needed; the build-time search (MAP-Elites, later, in the CLI) adds seeded variants.
// Output uses only components the given catalog lists (I1) and shows every field (I6).
import type { ScreenNode, ScreenPlan } from '../types';
import { binAbility } from './ability-bins';
import { bodyOf } from './body';
import { chooseChunks, type ChunkParams } from './chunk';
import { COMPONENT, buttonNode, headingNode, holdNodes, secondaryNode } from './nodes';
import type { SolveInput, SolveResult } from './spec';
import { chooseTargetPx } from './target-size';

const bad = (reason: 'bad-viewport' | 'bad-spec' | 'no-component', detail?: string): SolveResult =>
  detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };

export function solve(input: SolveInput): SolveResult {
  const { step, derived, catalog, viewportHeightPx } = input;
  if (!(Number.isFinite(viewportHeightPx) && viewportHeightPx > 0)) return bad('bad-viewport');
  for (const c of [COMPONENT.heading, COMPONENT.button]) {
    if (!catalog.components.has(c)) return bad('no-component', c);
  }

  // The warning is never dropped: without a way to show it the solve fails (WCAG 2.2.1).
  if (input.hold !== undefined && !catalog.components.has(COMPONENT.textBlock)) return bad('no-component', COMPONENT.textBlock);

  const got = bodyOf(step, derived.structural, catalog);
  if (!got.ok) return bad(got.reason, got.detail);
  const { body } = got;

  const { ability, tokens } = derived;
  // The solver sees ability only as bins (ability-bins.ts), so the plan cache key can too.
  const { a, b } = binAbility(ability);
  const targetPx = chooseTargetPx(b, tokens.targetPx, tokens.spacing, viewportHeightPx);
  const secondary = step.secondary ?? [];
  const params: ChunkParams = {
    a,
    b,
    widthPx: targetPx,
    gapPx: tokens.spacing,
    viewportPx: viewportHeightPx,
    limit: ability.chunkLimit,
    extraRows: secondary.length,
  };
  const { sizes, cost } = chooseChunks(body.metrics, params);

  const plans: ScreenPlan[] = [];
  let at = 0;
  sizes.forEach((size, i) => {
    const isLast = i === sizes.length - 1;
    // Only a form or a review is ever split, and both name an advance button; an info screen is one page.
    const primary = isLast ? ('submit' in step ? step.submit : undefined) : 'advance' in step ? step.advance : undefined;
    // The hold sits right after the h1 on every page in every mode. Its height is left out of the
    // cost model on purpose (ponytail: two rows), so a hold starting or ending never re-cuts the pages.
    const nodes: ScreenNode[] = [headingNode(step), ...(input.hold ? holdNodes(input.hold) : []), ...body.slice(at, at + size)];
    if (isLast) nodes.push(...body.last.nodes);
    // Primary first among the buttons, then back, cancel and the like, in the order given.
    if (primary !== undefined) nodes.push(buttonNode(primary));
    nodes.push(...secondary.map(secondaryNode));
    at += size;
    plans.push({
      v: 2, // ScreenPlan v2 (D-98): a mismatch with `PLAN_VERSION` is a compile error
      catalog: catalog.version,
      step: step.step,
      class: derived.classId,
      nodes,
      moreDetails: isLast ? [...body.last.moreDetails] : [],
      // Only a split step has pages (D-64); an unsplit step's plan omits the key.
      ...(sizes.length > 1 ? { page: { index: i, count: sizes.length } } : {}),
      source: input.source ?? 'live',
    });
  });
  return { ok: true, value: { plans, targetPx, cost } };
}
