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
    for (const [field, value] of Object.entries(tap.values ?? {})) if (!answer(field, value, tap.via)) return false;
    if (name === 'next') {
      d.nextPage();
      return true;
    }
    // The write this screen led into was declined or refused: Continue asks again (the reducer
    // refuses it while an earlier try's outcome is unknown, R3).
    const here = ix.byId.get(store.state().step);
    if (name === 'continue' && here?.kind === 'write') return runner.run(here.action);
    const to =
      name === 'continue' || name === 'choose'
        ? canAdvance(store.graph, store.state(), { hasVault: (k) => vault.has(k) })
        : name === 'back'
          ? previousStep(store.graph, store.state())
          : name === 'change'
            ? changeTarget(store.graph, store.state(), changeOwner(d.spec ?? {}, store.state().step, tap.arg ?? '') ?? '')
            : undefined;
    if (to !== undefined) {
      if (to === null || !enter(to)) return false;
      // A screen that leads into a write has no button of its own for it (the write step has no
      // screen): Continue is the visitor's yes to going on, and the runtime's dialog is the confirmation.
      const into = ix.byId.get(to);
      return into?.kind === 'write' ? runner.run(into.action) : true;
    }
    return act(name);
  };
}
