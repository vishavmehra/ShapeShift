// FlowGraph loader: migrate, validate against flow-graph.schema.json (Ajv strict), then lint.
// Pure and synchronous.
//
// VERIFY IN BROWSER: Ajv's runtime `compile()` builds code with `new Function`, which the sites' CSP
// (`script-src 'self' 'wasm-unsafe-eval'`, security.md §4) forbids. The default validator below is for
// Node, the CLI and tests. A browser bundle passes a precompiled validator (`ajv/dist/standalone`,
// performance.md); test/flow/load.test.ts proves the schema precompiles and agrees with this one.
import Ajv2020 from 'ajv/dist/2020';
import type { ErrorObject } from 'ajv/dist/2020';
import schema from '../../schemas/flow-graph.schema.json';
import { migrateFlowGraph } from '../migrate';
import type { FlowGraph, SsError } from '../types';
import { lintFlowGraph } from './lint';

/** The shape of an Ajv validate function, compiled at runtime or generated as standalone code. */
export interface GraphValidator {
  (data: unknown): boolean;
  errors?: readonly Pick<ErrorObject, 'instancePath' | 'message'>[] | null;
}

export type LoadResult =
  | { readonly ok: true; readonly graph: FlowGraph }
  | { readonly ok: false; readonly errors: readonly SsError[] };

let runtime: GraphValidator | undefined;

/** Compiled once, on first use. `discriminator` gives one error for a bad `kind` instead of one per branch. */
function runtimeValidator(): GraphValidator {
  runtime ??= new Ajv2020({ strict: true, allErrors: true, discriminator: true }).compile(schema);
  return runtime;
}

const invalid = (errors: readonly SsError[]): LoadResult => ({ ok: false, errors });

export function loadFlowGraph(input: unknown, validate: GraphValidator = runtimeValidator()): LoadResult {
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
