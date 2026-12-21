// A tap becomes FlowStore events, then (for an action) a request through the runner. The answers
// the page held are recorded first, one FieldAnswered each; a personal answer goes to the vault and
// the event carries only its pointer (R6). Nothing here calls a model (R2).
import { flowActionName } from '../compile/plan-walk';
import { canAdvance, changeTarget, previousStep } from '../flow/guards';
import { changeOwner } from '../flow/screen-spec';
import { indexGraph } from '../flow/state';
import type { SpecCopy } from '../flow/step-spec';
import type { FlowStore } from '../flow/store';
import type { BindingPath, JsonValue, StepId, VaultRef } from '../types';
import type { Vault } from '../vault/vault';
import type { Runner } from './actions';
import type { FieldProblem } from './errors';
import type { Tap } from './surface';

export function createTapHandler(d: {
  readonly store: FlowStore;
  readonly vault: Vault;
  readonly runner: Runner;
  /** `$flow.next`: show the following page of a split step. */
  readonly nextPage: () => void;
  /** The site spec: it maps a review group to the step that owns it (D-75). */
  readonly spec?: SpecCopy;
  /** Fields whose value the action wants as a number. */
  readonly numeric?: ReadonlySet<string>;
  /** The fields on the page now: `Next` on a split step needs these answered first. */
  readonly pageFields?: () => readonly string[];
  /** A press was refused because fields need an answer: the shell says which, in words (D-129). */
  readonly refused?: (problems: readonly FieldProblem[]) => void;
}): (tap: Tap) => Promise<boolean> {
  const { store, vault, runner } = d;
  const ix = indexGraph(store.graph);

  function answer(field: string, raw: string | number, via: Tap['via'] = 'touch'): boolean {
    const known = ix.fields.get(field);
    if (!known) return false;
    const value = d.numeric?.has(field) === true && typeof raw === 'string' ? Number(raw) : raw;
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
    let stored: JsonValue | VaultRef = value;
    if (known.vault) {
      const put = vault.set(field, String(value));
      if (!put.ok) return false;
      stored = put.ref;
    }
    return store.dispatch({ type: 'FieldAnswered', field, value: stored, via }).ok;
  }

  const answered = (field: string): boolean => store.state().answers[field] !== undefined;
  const required = (fields: readonly string[]): FieldProblem[] =>
    fields.filter((f) => !answered(f)).map((field) => ({ field, reason: 'required' as const }));
  /** A refused press is never silent: the fields that need an answer are named (WCAG 3.3.1). */
  const refuse = (problems: readonly FieldProblem[]): boolean => {
    if (problems.length > 0) d.refused?.(problems);
    return false;
  };

  const enter = (id: StepId): boolean => store.dispatch({ type: 'StepEntered', stepId: id }).ok;

  /** The step the action belongs to is this one, or the one this one leads into (flow.md S-11, S-12). */
  async function act(name: string): Promise<boolean> {
    const here = ix.byId.get(store.state().step);
    const owns = (s: typeof here): boolean => s !== undefined && (s.kind === 'write' || s.kind === 'irreversible') && s.action === name;
    if (owns(here)) return runner.run(name);
    const next = here !== undefined && 'next' in here ? ix.byId.get(here.next) : undefined;
    if (owns(next) && next !== undefined && enter(next.id)) return runner.run(name);
    // Undo and extend work from any later screen (flow.md S-11); the reducer decides if now is allowed.
    return ix.undoFor.has(name) || ix.extendFor.has(name) ? runner.run(name) : false;
  }

  return async (tap) => {
    const name = flowActionName(tap.action as BindingPath);
    if (name === undefined) return false;
    // A field the visitor emptied is a missing answer; one that cannot be used (not a number) is an invalid one.
    const bad: FieldProblem[] = [];
    for (const [field, value] of Object.entries(tap.values ?? {})) {
      if (value === '') bad.push({ field, reason: 'required' });
      else if (!answer(field, value, tap.via)) bad.push({ field, reason: 'invalid' });
    }
    if (bad.length > 0) return refuse(bad);
    if (name === 'next') {
      const missing = required(d.pageFields?.() ?? []);
      if (missing.length > 0) return refuse(missing);
      d.nextPage();
      return true;
    }
    const to =
      name === 'continue' || name === 'choose'
        ? canAdvance(store.graph, store.state(), { hasVault: (k) => vault.has(k) })
        : name === 'back'
          ? previousStep(store.graph, store.state())
          : name === 'change'
            ? changeTarget(store.graph, store.state(), changeOwner(d.spec ?? {}, store.state().step, tap.arg ?? '') ?? '')
            : undefined;
    if (to !== undefined) {
      const here = ix.byId.get(store.state().step);
      if (to === null && here !== undefined && (here.kind === 'collect' || here.kind === 'choose')) {
        return refuse(required(here.kind === 'collect' ? here.fields.map((f) => f.name) : [here.field]));
      }
      if (to === null || !enter(to)) return false;
      return true;
    }
    return act(name);
  };
}
