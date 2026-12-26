// `shapeshift lint`: the flow proofs, run from the shell (flow O-3, api-contracts section 3). Every rule is
// core's: the loader (migrate, schema, then `lintFlowGraph`) and `lintAgainstActions` against the site's
// contracts. Among them: `unique-fields` (a field name answered twice, by a collect or a choose step) and `vault` (more than
// VAULT_MAX_FIELDS vault fields in the graph), both from core's `lintFlowGraph`, run by the loader before anything here (test/lint-fields.test.ts).
// This file adds one thing core cannot see from the graph: a review must list every price
// field of the quote (I8 would refuse the screen at build; this says so before a build). PURE.
import * as validators from '../../core/src/compile/generated/validators.generated';
import { lintAgainstActions } from '../../core/src/flow/lint';
import { loadFlowGraph } from '../../core/src/flow/load';
import type { FlowGraph, SsError } from '../../core/src/types';
import { LINT_MSG } from './messages-owner';
import type { ContractSource } from './site-files';

export interface Finding {
  readonly rule: string;
  readonly detail: string;
}

export interface LintOutcome {
  readonly flow: string | undefined;
  readonly steps: number;
  readonly findings: readonly Finding[];
  /** False when the graph itself failed, so the checks against the actions did not run. */
  readonly againstActions: boolean;
  /** False when the site has no review basis, so `review-prices` did not run. */
  readonly reviewChecked: boolean;
}

/** Core's lint errors read `rule: detail`; loader errors (schema, version) carry no rule name. */
function findingOf(e: SsError): Finding {
  const at = e.detail.indexOf(': ');
  return e.at === 'flow.lint' && at > 0 ? { rule: e.detail.slice(0, at), detail: e.detail.slice(at + 2) } : { rule: 'schema', detail: e.detail };
}

function reviewPrices(graph: FlowGraph, review: NonNullable<ContractSource['review']>): Finding[] {
  const found: Finding[] = [];
  for (const step of graph.steps) {
    if (step.kind !== 'review') continue;
    const basis = review(step.for);
    if (basis === undefined) {
      found.push({ rule: 'review-prices', detail: LINT_MSG.reviewMissing(step.id, step.for) });
      continue;
    }
    const listed = new Set(basis.reviewDetails.map((k) => basis.aliases?.[k] ?? k));
    for (const price of basis.priceFields) {
      if (!listed.has(price)) found.push({ rule: 'review-prices', detail: LINT_MSG.reviewPrice(step.id, step.for, price) });
    }
  }
  return found;
}

export function lintFlows(flows: unknown, source: ContractSource): LintOutcome {
  const loaded = loadFlowGraph(flows, validators.flowGraph);
  if (!loaded.ok) {
    return { flow: undefined, steps: 0, findings: loaded.errors.map(findingOf), againstActions: false, reviewChecked: false };
  }
  const { graph } = loaded;
  const findings = [...lintAgainstActions(graph, source.contracts).map(findingOf), ...(source.review ? reviewPrices(graph, source.review) : [])];
  return { flow: graph.flow, steps: graph.steps.length, findings, againstActions: true, reviewChecked: source.review !== undefined };
}
