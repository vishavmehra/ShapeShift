// FlowGraph loader: migrate, validate against flow-graph.schema.json, then lint. Pure and synchronous.
//
// The default validator is the one generated at build time (compile/generated, standalone Ajv code).
// This file never imports Ajv: its runtime compile() builds code with `new Function`, which the sites'
// CSP (`script-src 'self' 'wasm-unsafe-eval'`, security.md §4) forbids. test/flow/load.test.ts proves
// the generated validator and a freshly compiled one agree.
import { flowGraph as generated } from '../compile/generated/validators.browser.generated';
import { migrateFlowGraph } from '../migrate';
import type { FlowGraph, SsError } from '../types';
import { lintFlowGraph } from './lint';

/** The shape of an Ajv validate function, generated as standalone code or compiled in a test. */
export interface GraphValidator {
  (data: unknown): boolean;
  errors?: readonly { readonly instancePath: string; readonly message?: string }[] | null;
}

export type LoadResult =
  | { readonly ok: true; readonly graph: FlowGraph }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const invalid = (errors: readonly SsError[]): LoadResult => ({ ok: false, errors });

export function loadFlowGraph(input: unknown, validate: GraphValidator = generated): LoadResult {
  const migrated = migrateFlowGraph(input);
  if (!migrated.ok) return invalid([migrated.error]);
  if (!validate(migrated.value)) {
    return invalid(
      (validate.errors ?? []).map((e) => ({
        code: 'VALIDATION' as const,
        detail: `${e.instancePath || '/'} ${e.message ?? 'invalid'}`,
        at: 'flow.load',
      })),
    );
  }
  // The schema mirrors types/flow-graph.ts, so a value that passed is a FlowGraph.
  const graph = migrated.value as FlowGraph;
  const lint = lintFlowGraph(graph);
  return lint.length > 0 ? invalid(lint) : { ok: true, graph };
}
