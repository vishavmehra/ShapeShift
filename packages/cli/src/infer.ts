// `shapeshift infer` (flow O-1): a FlowGraph draft from a site's action contracts. PURE and
// deterministic: same contracts in, same graph out. No model, no clock. It is a draft for the owner
// to review (O-2); `lint` and `build` then prove it. Rules, in the order they apply:
//   1. The flow commits the first irreversible action. Its inputs are walked in `required` order.
//   2. An input is filled, in this order, by: an earlier output (a read or write action whose output
//      requires that name and which does not take it as input, so an echo does not count); a choose
//      over an array output whose items have an `id` with the input's own schema; else a collect field.
//   3. Reads that nothing needed: a quote (a read with a price output that echoes an input of its own)
//      goes just before the review; a read with no required input goes first; any other read becomes
//      an info step once its inputs exist.
//   4. A write step's `undo` and `extend` are the unused writes its output can feed (`extend`: the one
//      whose output is part of the write's own output).
//   5. The vault step asks for the committing action's `slyData.reads`; then review, commit, result.
//   6. `reconcile_with` is the first read whose output has a boolean `found`. Without one there is
//      no safe draft (R3: an unknown outcome is read, never retried), so inference refuses.
import canonicalize from 'canonicalize';
import { priceFieldsOf, propertySchema, resolvePath } from '../../core/src/compile/schema-path';
import type { ActionContract, ActionSchema, CollectField, FlowGraph, FlowStep } from '../../core/src/types';
import { INFER } from './config';

export type InferProblem =
  | { readonly kind: 'missing-schema'; readonly actions: readonly string[] }
  | { readonly kind: 'no-irreversible' }
  | { readonly kind: 'no-reconcile'; readonly action: string };

export interface InferNote {
  readonly kind: 'unused' | 'other-irreversible' | 'optional';
  readonly action: string;
  /** For `optional`: the input the draft does not ask for. */
  readonly arg?: string;
}

export type InferResult =
  | { readonly ok: true; readonly graph: FlowGraph; readonly notes: readonly InferNote[] }
  | { readonly ok: false; readonly problem: InferProblem };

type StepNoNext<T> = T extends unknown ? Omit<T, 'next'> : never;
/** A step before `next` is linked, with the input names it makes available. */
interface Entry {
  readonly step: StepNoNext<FlowStep>;
  readonly gives: readonly string[];
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const propNames = (schema: ActionSchema | undefined): string[] => {
  const props = schema?.['properties'];
  return isObject(props) ? Object.keys(props) : [];
};
const requiredOf = (schema: ActionSchema | undefined): string[] => {
  const req = schema?.['required'];
  return Array.isArray(req) ? req.filter((r): r is string => typeof r === 'string') : [];
};
const sameSchema = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && canonicalize(a) === canonicalize(b);

export function inferFlow(contracts: readonly ActionContract[]): InferResult {
  const lacking = contracts.filter((c) => !isObject(c.inputSchema) || !isObject(c.outputSchema)).map((c) => c.name);
  if (lacking.length > 0) return { ok: false, problem: { kind: 'missing-schema', actions: lacking } };
  const target = contracts.find((c) => c.effect === 'irreversible');
  if (target === undefined) return { ok: false, problem: { kind: 'no-irreversible' } };
  const reconcile = contracts.find((c) => c.effect === 'read' && propertySchema(c.outputSchema ?? {}, 'found')?.['type'] === 'boolean');
  if (reconcile === undefined) return { ok: false, problem: { kind: 'no-reconcile', action: target.name } };

  const out = (c: ActionContract): ActionSchema => c.outputSchema ?? {};
  const entries: Entry[] = [];
  const emitted = new Set<string>();
  const active = new Set<string>();
  const referenced = new Set<string>([target.name, reconcile.name]);
  const available = new Set<string>();
  const taken = new Set<string>([INFER.reservedId, INFER.reviewId, INFER.commitId, INFER.resultId, INFER.detailsId]);
  const uniqueId = (base: string): string => {
    let id = base;
    for (let n = 2; taken.has(id); n += 1) id = `${base}_${n}`;
    taken.add(id);
    return id;
  };

  /** The action whose output fills `arg`: it requires the name in its output and does not take it as input. */
  const issuer = (arg: string, user: ActionContract): ActionContract | undefined =>
    contracts.find(
      (c) =>
        (c.effect === 'read' || c.effect === 'write') &&
        c !== user && c !== target && !active.has(c.name) &&
        requiredOf(out(c)).includes(arg) && propNames(out(c)).includes(arg) && !propNames(c.inputSchema).includes(arg),
    );

  /** A read whose array output has items with an `id` shaped like `arg`: the visitor picks one. */
  const optionsFor = (arg: string, schema: ActionSchema | undefined): { action: ActionContract; path: string } | undefined => {
    for (const c of contracts) {
      if (c.effect !== 'read' || c === target || active.has(c.name)) continue;
      for (const prop of propNames(out(c))) {
        if (propertySchema(out(c), prop)?.['type'] === 'array' && sameSchema(resolvePath(out(c), [prop, 'id']), schema)) return { action: c, path: `${c.name}.${prop}` };
      }
    }
    return undefined;
  };

  /** The unused writes a write's output can feed: `extend` repeats part of that output, `undo` is another. */
  const writeLinks = (write: ActionContract): { undo?: string; extend?: string } => {
    const outs = propNames(out(write));
    const feedable = contracts.filter(
      (c) => c.effect === 'write' && c !== write && !emitted.has(c.name) && requiredOf(c.inputSchema).every((p) => outs.includes(p)),
    );
    const extend = feedable.find((c) => propNames(out(c)).length > 0 && propNames(out(c)).every((p) => outs.includes(p)));
    const undo = feedable.find((c) => c !== extend);
    for (const c of [extend, undo]) if (c !== undefined) referenced.add(c.name);
    return { ...(undo ? { undo: undo.name } : {}), ...(extend ? { extend: extend.name } : {}) };
  };

  const push = (step: Entry['step'], gives: readonly string[]): void => {
    entries.push({ step, gives });
    for (const g of gives) available.add(g);
  };

  function emit(action: ActionContract): void {
    if (emitted.has(action.name)) return;
    active.add(action.name);
    satisfy(action);
    active.delete(action.name);
    emitted.add(action.name);
    referenced.add(action.name);
    const id = uniqueId(action.name);
    const gives = propNames(out(action));
    if (action.effect === 'write') push({ id, kind: 'write', action: action.name, ...writeLinks(action) }, gives);
    else push({ id, kind: 'read', action: action.name }, gives);
  }

  function satisfy(action: ActionContract): void {
    for (const arg of requiredOf(action.inputSchema)) {
      if (available.has(arg)) continue;
      const from = issuer(arg, action);
      if (from !== undefined) emit(from);
      if (available.has(arg)) continue;
      const schema = propertySchema(action.inputSchema, arg);
      const options = optionsFor(arg, schema);
      if (options !== undefined) {
        emit(options.action);
        const id = uniqueId(`${INFER.choosePrefix}${arg}`);
        push({ id, kind: 'choose', title_key: INFER.stepTitle(id), options_from: options.path, field: arg }, [arg]);
      } else {
        const id = uniqueId(`${INFER.askPrefix}${arg}`);
        push({ id, kind: 'collect', title_key: INFER.stepTitle(id), fields: [{ name: arg, action: action.name, arg }] }, [arg]);
      }
    }
  }

  satisfy(target);
  const chain = [...entries];

  // Reads nothing needed: head (no inputs), info (after their inputs exist), priced (before the review).
  const head: Entry[] = [];
  const after = new Map<number, Entry[]>();
  const priced: Entry[] = [];
  const slot = (needs: readonly string[], quote: boolean): 'head' | 'priced' | number | undefined => {
    if (quote) return needs.every((n) => available.has(n)) ? 'priced' : undefined;
    if (needs.length === 0) return 'head';
    const seen = new Set<string>();
    for (const [i, e] of chain.entries()) {
      for (const g of e.gives) seen.add(g);
      if (needs.every((n) => seen.has(n))) return i;
    }
    return undefined;
  };
  for (const read of contracts.filter((c) => c.effect === 'read' && !referenced.has(c.name))) {
    const echoes = propNames(read.inputSchema).some((p) => propNames(out(read)).includes(p));
    const where = slot(requiredOf(read.inputSchema), echoes && priceFieldsOf(out(read)).length > 0);
    if (where === undefined) continue;
    const id = uniqueId(read.name);
    const as = (step: Entry['step'], gives: readonly string[]): Entry => ({ step, gives });
    if (typeof where === 'number') after.set(where, [...(after.get(where) ?? []), as({ id, kind: 'info', title_key: INFER.stepTitle(id), data_from: read.name }, [])]);
    else (where === 'head' ? head : priced).push(as({ id, kind: 'read', action: read.name }, propNames(out(read))));
    referenced.add(read.name);
  }

  const tail: Entry[] = [...priced];
  const vault = target.slyData?.reads ?? [];
  if (vault.length > 0) {
    const fields: CollectField[] = vault.map((name) => {
      const token = INFER.autocomplete.find(([pattern]) => pattern.test(name))?.[1];
      return { name, vault: true, ...(token ? { autocomplete: token } : {}) };
    });
    tail.push({ step: { id: INFER.detailsId, kind: 'collect', title_key: INFER.stepTitle(INFER.detailsId), fields }, gives: vault });
  }
  tail.push({ step: { id: INFER.reviewId, kind: 'review', title_key: INFER.stepTitle(INFER.reviewId), for: target.name }, gives: [] });
  tail.push({ step: { id: INFER.commitId, kind: 'irreversible', action: target.name, reconcile_with: reconcile.name }, gives: [] });

  const ordered: Entry[] = [...head, ...chain.flatMap((e, i) => [e, ...(after.get(i) ?? [])]), ...tail];
  const ids = [...ordered.map((e) => e.step.id), INFER.resultId];
  const steps: FlowStep[] = [
    ...ordered.map((e, i) => ({ ...e.step, next: ids[i + 1] ?? INFER.resultId }) as FlowStep),
    { id: INFER.resultId, kind: 'result', title_key: INFER.resultTitle },
  ];

  const notes: InferNote[] = [
    ...contracts.filter((c) => c.effect === 'irreversible' && c !== target).map((c): InferNote => ({ kind: 'other-irreversible', action: c.name })),
    ...contracts.filter((c) => !referenced.has(c.name) && c.effect !== 'irreversible').map((c): InferNote => ({ kind: 'unused', action: c.name })),
    ...[...new Map(
      contracts
        .filter((c) => emitted.has(c.name) || c === target)
        .flatMap((c) => propNames(c.inputSchema).filter((p) => !requiredOf(c.inputSchema).includes(p)).map((arg): [string, InferNote] => [arg, { kind: 'optional', action: c.name, arg }])),
    ).values()],
  ];
  const choices = steps.flatMap((s) => (s.kind === 'choose' ? [s.id] : []));
  return {
    ok: true,
    notes,
    graph: {
      version: 1,
      flow: target.name,
      title_key: INFER.flowTitle(target.name),
      steps,
      suggestable: [INFER.reviewId, ...choices],
    },
  };
}
