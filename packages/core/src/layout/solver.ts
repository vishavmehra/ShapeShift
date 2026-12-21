// Layout solver (technical-doc §5.3). Pure, deterministic and string-free: same input, same plans.
// Stage 1 picks the tap-target size from the visitor's Fitts slope (target-size.ts); stage 2 cuts
// the fields into screens under the chunk limit (chunk.ts). No random choice exists anywhere, so
// no seed is needed; the build-time search (MAP-Elites, later, in the CLI) adds seeded variants.
// Output uses only components the given catalog lists (I1) and shows every field (I6).
import type { ScreenNode, ScreenPlan } from '../types';
import { chooseChunks, type ChunkParams } from './chunk';
import { COMPONENT, buttonNode, headingNode, planField, type FieldPlan, type SchemaNode } from './nodes';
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

  const fields: FieldPlan[] = [];
  for (const f of step.fields) {
    const got = planField(f, derived.structural, catalog);
    if (!got.ok) return bad(got.reason, got.detail);
    fields.push(got.plan);
  }

  const { ability, tokens } = derived;
  const targetPx = chooseTargetPx(ability.fittsB, tokens.targetPx, tokens.spacing, viewportHeightPx);
  const params: ChunkParams = {
    a: ability.fittsA,
    b: ability.fittsB,
    widthPx: targetPx,
    gapPx: tokens.spacing,
    viewportPx: viewportHeightPx,
    limit: ability.chunkLimit,
  };
  const { sizes, cost } = chooseChunks(fields.map((f) => f.metric), params);

  const plans: ScreenPlan[] = [];
  let at = 0;
  sizes.forEach((size, i) => {
    const nodes: SchemaNode[] = [headingNode(step)];
    for (const f of fields.slice(at, at + size)) nodes.push(f.node, ...(f.more ? [f.more] : []));
    nodes.push(buttonNode(i === sizes.length - 1 ? step.submit : step.advance));
    at += size;
    plans.push({
      v: 1,
      catalog: catalog.major,
      step: step.step,
      class: derived.classId,
      // The one cast: SchemaNode follows catalog.schema.json, ScreenNode (types/) lags it.
      nodes: nodes as unknown as readonly ScreenNode[],
      moreDetails: [],
      source: input.source ?? 'live',
    });
  });
  return { ok: true, value: { plans, targetPx, cost } };
}
