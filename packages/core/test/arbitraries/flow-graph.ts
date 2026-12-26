// A generator of small, valid FlowGraphs (T-549, docs/testing.md §4.3). Test-only. Every graph it makes passes the schema and the lint of
// flow/lint.ts (arbitraries/flow-graph.test.ts proves it on every run), so a property can take "any valid flow" instead of the one hotel
// graph (`arbFlowGraph`, which stays beside it in index.ts).
//
// The shape is one straight chain, which is what the lint accepts: collect steps, up to two reads, a choose over the first read, an info
// over the last, a write with an optional undo and extend, then a review and an irreversible step for one action, then the result. Every
// part is optional; the result is always there. Names are fresh counters, so no field is answered twice. Action names are placeholders:
// the graph says nothing about contracts, so `lintAgainstActions` needs a contract set a test writes for the graph it draws.
import fc from 'fast-check';
import type { CollectField, CopyKey, FlowGraph, FlowStep } from '../../src/types';

const READS = ['read_a', 'read_b'] as const;
const WRITE = 'write_a';
const UNDO = 'write_undo';
const EXTEND = 'write_more';
const COMMIT = 'commit_x';
const CHECK = 'check_x';
const STEP_MAX = 64; // the schema's maxItems for steps; far above anything drawn here

interface Draw {
  readonly flow: string;
  readonly collects: readonly (readonly { readonly vault: boolean; readonly autocomplete: string | undefined }[])[];
  readonly reads: number;
  readonly choose: boolean;
  readonly info: boolean;
  readonly write: { readonly undo: boolean; readonly extend: boolean } | undefined;
  readonly commit: boolean;
  readonly titled: boolean;
  readonly suggest: readonly number[];
}

type Make = (id: string, next: string) => FlowStep;

/** The steps of one draw, before ids are given: each is made once it knows its own id and the next one's. */
function parts(d: Draw): Make[] {
  let names = 0;
  const fresh = (): string => `f${(names += 1)}`;
  const out: Make[] = [];
  for (const fields of d.collects) {
    const list: CollectField[] = fields.map((f) =>
      f.vault
        ? { name: fresh(), vault: true as const, ...(f.autocomplete === undefined ? {} : { autocomplete: f.autocomplete }) }
        : { name: fresh(), action: READS[0], arg: 'arg' },
    );
    out.push((id, next) => ({ id, kind: 'collect', fields: list, next }));
  }
  for (let i = 0; i < d.reads; i += 1) {
    const action = READS[i] ?? READS[0];
    out.push((id, next) => ({ id, kind: 'read', action, next }));
  }
  if (d.choose && d.reads > 0) {
    const field = fresh();
    out.push((id, next) => ({ id, kind: 'choose', options_from: `${READS[0]}.items`, field, next }));
  }
  if (d.info && d.reads > 0) {
    const from = READS[d.reads - 1] ?? READS[0];
    out.push((id, next) => ({ id, kind: 'info', data_from: from, next }));
  }
  const write = d.write;
  if (write !== undefined) {
    out.push((id, next) => ({ id, kind: 'write', action: WRITE, ...(write.undo ? { undo: UNDO } : {}), ...(write.extend ? { extend: EXTEND } : {}), next }));
  }
  if (d.commit) {
    out.push((id, next) => ({ id, kind: 'review', for: COMMIT, next }));
    out.push((id, next) => ({ id, kind: 'irreversible', action: COMMIT, reconcile_with: CHECK, next }));
  }
  return out;
}

/** One draw made into a graph: ids s0, s1, ... in order, each step's `next` the following id, a result last. */
function build(d: Draw): FlowGraph {
  const made = parts(d);
  const count = made.length + 1;
  const idOf = (i: number): string => `s${i}`;
  const titled = (id: string): { title_key?: CopyKey } => (d.titled ? { title_key: `step.${id}.title` as CopyKey } : {});
  const steps: FlowStep[] = [
    ...made.map((make, i) => ({ ...make(idOf(i), idOf(i + 1)), ...titled(idOf(i)) }) as FlowStep),
    { id: idOf(count - 1), kind: 'result', ...titled(idOf(count - 1)) },
  ];
  const suggestable = [...new Set(d.suggest.map((i) => idOf(i % count)))];
  return {
    version: 1,
    flow: d.flow,
    title_key: 'flow.title' as CopyKey,
    steps,
    ...(suggestable.length > 0 ? { suggestable } : {}),
  };
}

/** A small valid FlowGraph: one to a dozen steps in a chain, every optional part drawn independently. */
export const arbSmallFlowGraph: fc.Arbitrary<FlowGraph> = fc
  .record({
    flow: fc.stringMatching(/^[a-z][a-zA-Z0-9_]{0,15}$/),
    collects: fc.array(
      fc.array(fc.record({ vault: fc.boolean(), autocomplete: fc.option(fc.constantFrom('name', 'email', 'tel'), { nil: undefined }) }), { minLength: 1, maxLength: 2 }),
      { maxLength: 2 },
    ),
    reads: fc.integer({ min: 0, max: READS.length }),
    choose: fc.boolean(),
    info: fc.boolean(),
    write: fc.option(fc.record({ undo: fc.boolean(), extend: fc.boolean() }), { nil: undefined }),
    commit: fc.boolean(),
    titled: fc.boolean(),
    suggest: fc.array(fc.nat(STEP_MAX), { maxLength: 4 }),
  })
  .map(build);
