// FlowGraph lint core (api-contracts §3 rule table). Pure. `lintFlowGraph` needs only the graph
// (the loader runs it); `lintAgainstActions` also needs the site's action contracts (CLI `lint`).
// Messages name steps, actions and fields, never visitor values.
import { VAULT_MAX_FIELDS } from '../config/thresholds';
import type { ActionContract, ActionName, Effect, FlowGraph, FlowStep, SsError } from '../types';

const err = (rule: string, detail: string): SsError => ({
  code: 'VALIDATION',
  detail: `${rule}: ${detail}`,
  at: 'flow.lint',
});

/** Steps in walk order from `steps[0]` along `next`; stops at a repeat. */
function walk(graph: FlowGraph): { order: FlowStep[]; cyclic: boolean } {
  const byId = new Map(graph.steps.map((s) => [s.id, s] as const));
  const order: FlowStep[] = [];
  const seen = new Set<string>();
  let cur: FlowStep | undefined = graph.steps[0];
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    order.push(cur);
    cur = 'next' in cur ? byId.get(cur.next) : undefined;
  }
  return { order, cyclic: cur !== undefined };
}

/** The action a step runs when entered (reads, writes, irreversible, and an info step's data). */
export const stepAction = (s: FlowStep): ActionName | undefined =>
  s.kind === 'read' || s.kind === 'write' || s.kind === 'irreversible'
    ? s.action
    : s.kind === 'info'
      ? s.data_from
      : undefined;

export function lintFlowGraph(graph: FlowGraph): readonly SsError[] {
  const out: SsError[] = [];
  const ids = new Set<string>();
  for (const s of graph.steps) {
    if (ids.has(s.id)) out.push(err('unique-ids', `step id ${s.id} is used twice`));
    ids.add(s.id);
  }
  for (const s of graph.steps) {
    if ('next' in s && !ids.has(s.next)) out.push(err('next', `${s.id}.next points to missing step ${s.next}`));
  }
  const { order, cyclic } = walk(graph);
  const reached = new Set(order.map((s) => s.id));
  if (cyclic) out.push(err('reachable', 'the steps form a loop and never reach a result'));
  else if (order.at(-1)?.kind !== 'result') out.push(err('reachable', 'the last step is not a result'));
  for (const s of graph.steps) if (!reached.has(s.id)) out.push(err('reachable', `step ${s.id} is unreachable`));

  const names = new Set<string>();
  let vaultFields = 0;
  const claim = (name: string, where: string): void => {
    if (names.has(name)) out.push(err('unique-fields', `field ${name} is answered twice (${where})`));
    names.add(name);
  };
  order.forEach((s, i) => {
    const before = order.slice(0, i);
    const after = order.slice(i + 1);
    if (s.kind === 'collect') {
      for (const f of s.fields) {
        claim(f.name, s.id);
        if ('vault' in f) vaultFields += 1;
      }
    } else if (s.kind === 'choose') {
      claim(s.field, s.id);
      const root = s.options_from.split('.')[0];
      if (!before.some((b) => b.kind === 'read' && b.action === root)) {
        out.push(err('options', `${s.id}.options_from ${s.options_from} needs an earlier read of ${String(root)}`));
      }
    } else if (s.kind === 'review') {
      if (!after.some((a) => a.kind === 'irreversible' && a.action === s.for)) {
        out.push(err('review', `${s.id} reviews ${s.for} but no later step runs it`));
      }
    } else if (s.kind === 'irreversible') {
      if (!before.some((b) => b.kind === 'review' && b.for === s.action)) {
        out.push(err('review-before-irreversible', `${s.id} (${s.action}) has no earlier review step for it`));
      }
      if (s.reconcile_with === s.action) out.push(err('reconcile', `${s.id}.reconcile_with must be a different (read) action`));
    } else if (s.kind === 'write') {
      if (s.undo === s.action) out.push(err('undo', `${s.id}.undo must differ from its action`));
      if (s.extend !== undefined && (s.extend === s.action || s.extend === s.undo)) {
        out.push(err('extend', `${s.id}.extend must differ from its action and its undo`));
      }
    }
  });
  if (vaultFields > VAULT_MAX_FIELDS) out.push(err('vault', `more than ${VAULT_MAX_FIELDS} vault fields`));
  for (const id of graph.suggestable ?? []) {
    if (!ids.has(id)) out.push(err('suggestable', `${id} is not a step`));
  }
  return out;
}

// ---- contract-aware lint ------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const propNames = (schema: unknown): string[] =>
  isRecord(schema) && isRecord(schema['properties']) ? Object.keys(schema['properties']) : [];
const requiredNames = (schema: unknown): string[] =>
  isRecord(schema) && Array.isArray(schema['required']) ? schema['required'].filter((r): r is string => typeof r === 'string') : [];

/**
 * Checks the graph against the site's action contracts: every action exists with the effect its
 * step needs (I3, D-34), every collected arg exists (I2), every vault field is read by an action
 * and every `slyData.reads` key is collected (privacy), and every required input of every action
 * can be filled by an answer or by an earlier action's output (so the flow can actually run).
 */
export function lintAgainstActions(graph: FlowGraph, actions: readonly ActionContract[]): readonly SsError[] {
  const out: SsError[] = [];
  const by = new Map(actions.map((a) => [a.name, a] as const));
  const { order } = walk(graph);
  const available = new Set<string>();
  const argFields = new Set<string>(); // `${action}.${arg}` filled by a collect field
  const vaultNames = new Set<string>();
  const sly = new Set<string>();

  const need = (name: ActionName, effect: Effect, where: string): ActionContract | undefined => {
    const a = by.get(name);
    if (!a) out.push(err('action', `${where}: unknown action ${name}`));
    else if (a.effect !== effect) out.push(err('effect', `${where}: ${name} is ${a.effect}, expected ${effect}`));
    return a;
  };
  const inputsFilled = (a: ActionContract | undefined, where: string): void => {
    if (!a) return;
    for (const p of requiredNames(a.inputSchema)) {
      if (!available.has(p) && !argFields.has(`${a.name}.${p}`)) out.push(err('args', `${where}: ${a.name} needs ${p}, which no earlier step provides`));
    }
    for (const k of a.slyData?.reads ?? []) sly.add(k);
  };
  const provide = (a: ActionContract | undefined): void => propNames(a?.outputSchema).forEach((p) => available.add(p));

  for (const s of order) {
    const at = s.id;
    if (s.kind === 'collect') {
      for (const f of s.fields) {
        available.add(f.name);
        if ('vault' in f) {
          vaultNames.add(f.name);
        } else {
          argFields.add(`${f.action}.${f.arg}`);
          const a = by.get(f.action);
          if (!a) out.push(err('action', `${at}: unknown action ${f.action}`));
          else if (!propNames(a.inputSchema).includes(f.arg)) out.push(err('I2', `${at}: ${f.action} has no input ${f.arg}`));
        }
      }
    } else if (s.kind === 'choose') {
      available.add(s.field);
      need(s.options_from.split('.')[0] ?? '', 'read', at);
    } else if (s.kind === 'read' || s.kind === 'info') {
      const a = need(stepAction(s) ?? '', 'read', at);
      inputsFilled(a, at);
      provide(a);
    } else if (s.kind === 'write') {
      const a = need(s.action, 'write', at);
      inputsFilled(a, at);
      provide(a);
      if (s.undo) inputsFilled(need(s.undo, 'write', `${at}.undo`), `${at}.undo`);
      if (s.extend) inputsFilled(need(s.extend, 'write', `${at}.extend`), `${at}.extend`);
    } else if (s.kind === 'review') {
      need(s.for, 'irreversible', at);
    } else if (s.kind === 'irreversible') {
      const a = need(s.action, 'irreversible', at);
      inputsFilled(a, at);
      inputsFilled(need(s.reconcile_with, 'read', `${at}.reconcile_with`), `${at}.reconcile_with`);
      provide(a);
    }
  }
  for (const v of vaultNames) if (!sly.has(v)) out.push(err('privacy', `vault field ${v} is not in any action's slyData.reads`));
  for (const k of sly) if (!vaultNames.has(k)) out.push(err('privacy', `slyData.reads ${k} is never collected into the vault`));
  return out;
}
