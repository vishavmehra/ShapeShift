// A tap becomes FlowStore events, then (for an action) a request through the runner. The answers
// the page held are recorded first, one FieldAnswered each; a personal answer goes to the vault and
// the event carries only its pointer (R6). Nothing here calls a model (R2).
import { CHECK_AGAIN } from '../compile/render/chrome';
import { flowActionName } from '../compile/plan-walk';
import { alternativeRoute, canAdvance, changeTarget, previousStep } from '../flow/guards';
import { changeOwner } from '../flow/screen-spec';
import { runFrom } from '../flow/runs';
import { indexGraph, RECONCILE } from '../flow/state';
import type { SpecCopy } from '../flow/step-spec';
import type { FlowStore } from '../flow/store';
import type { ActionName, BindingPath, CollectStep, JsonValue, ReadStep, StepId, VaultRef } from '../types';
import type { Vault } from '../vault/vault';
import type { Runner } from './actions';
import type { FieldProblem } from './errors';
import type { Tap } from './surface';
import type { TeachBackRun } from './teachback-run';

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
  /** The hold step's extend action while More time is on offer (D-113); the `extend` intent runs it. Null: none now. */
  readonly extendAction?: () => ActionName | null;
  /** A press was refused because fields need an answer: the shell says which, in words (D-129). */
  readonly refused?: (problems: readonly FieldProblem[]) => void;
  /** The first step of the screen that shows a step: Back leaves a merged screen whole (lean, D-156). */
  readonly screenStart?: (id: StepId) => StepId;
  /** Runs the walk over a merged screen's steps with no screen drawn for the steps it passes through (D-156). Default: just run it. */
  readonly quietly?: <T>(move: () => T) => T;
  /** Resolves when every read that a step entry started has settled: the lean room page waits for the room's details before it holds (D-156). */
  readonly settled?: () => Promise<void>;
  /** The question asked before the irreversible action's dialog (one-step). Absent: none. */
  readonly teach?: TeachBackRun;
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

  /**
   * One answer from the page. The room page keeps showing its list after the hold failed or was declined (the flow
   * stands on the hold step then): a room that is the one already chosen needs nothing, and a different one takes
   * the flow back to the choice first (D-156). On every other page the field belongs to the step on show.
   */
  function settle(field: string, raw: string | number, via: Tap['via']): boolean {
    const owner = ix.fields.get(field);
    const at = store.state();
    if (owner === undefined || owner.step === at.step || owner.vault) return answer(field, raw, via);
    if (String(at.answers[field]) === String(raw)) return true;
    return at.trail.includes(owner.step) && enter(owner.step) && answer(field, raw, via);
  }
  const required = (fields: readonly string[]): FieldProblem[] =>
    fields.filter((f) => !answered(f)).map((field) => ({ field, reason: 'required' as const }));
  /** A refused press is never silent: the fields that need an answer are named (WCAG 3.3.1). */
  const refuse = (problems: readonly FieldProblem[]): boolean => {
    if (problems.length > 0) d.refused?.(problems);
    return false;
  };

  const enter = (id: StepId): boolean => store.dispatch({ type: 'StepEntered', stepId: id }).ok;

  /**
   * A read that failed is asked again (R3 dedupes only a write that may have happened). The read has no screen
   * of its own, so the visitor presses the button of the screen still shown: "Show rooms" again, or "Hold this
   * room" again when the hold stands and only its quote failed. Nothing the screen held is answered again.
   */
  function retryOf(name: string): ReadStep | undefined {
    const s = store.state();
    const here = ix.byId.get(s.step);
    if (here?.kind !== 'read' || s.phase !== 'failed') return undefined;
    const standing = store.graph.steps.some((w) => w.kind === 'write' && w.action === name && w.next === here.id);
    return name === 'continue' || standing ? here : undefined;
  }

  /** The step the action belongs to is this one, or the one this one leads into (flow.md S-11, S-12). */
  async function act(name: string): Promise<boolean> {
    const here = ix.byId.get(store.state().step);
    const owns = (s: typeof here): boolean => s !== undefined && (s.kind === 'write' || s.kind === 'irreversible') && s.action === name;
    if (owns(here)) return runner.run(name);
    const next = here !== undefined && 'next' in here ? ix.byId.get(here.next) : undefined;
    if (owns(next) && next !== undefined) {
      // One-step: a question about the fact comes first; the runtime's dialog follows it (R3).
      const asked = next.kind === 'irreversible' ? d.teach?.begin(async () => enter(next.id) && runner.run(name)) : undefined;
      if (asked !== undefined) return asked;
      if (enter(next.id)) return runner.run(name);
    }
    // The lean room page (D-156): a chosen room is held from the list. The room's details are read on the way (their
    // step has no screen of its own), then the hold runs as it does from the details screen: one dialog, never twice.
    const holds = here?.kind === 'choose' && next?.kind === 'info' ? ix.byId.get(next.next) : undefined;
    if (here?.kind === 'choose' && next?.kind === 'info' && holds !== undefined && owns(holds)) {
      if (!answered(here.field)) return refuse(required([here.field]));
      if (!enter(next.id)) return false;
      await d.settled?.();
      const at = store.state();
      return at.step === next.id && at.phase === 'collecting' && enter(holds.id) ? runner.run(name) : false;
    }
    // Undo and extend work from any later screen (flow.md S-11); the reducer decides if now is allowed.
    return ix.undoFor.has(name) || ix.extendFor.has(name) ? runner.run(name) : false;
  }

  /**
   * The steps the shown screen asks at once (lean, D-156): from the current step on, the run of collect steps whose
   * fields all sit on the page. One step is the ordinary screen and is not a run, so it returns none.
   */
  function askedTogether(): readonly CollectStep[] {
    const onPage = new Set(d.pageFields?.() ?? []);
    const held: CollectStep[] = [];
    for (const s of runFrom(store.graph, store.state().step)) {
      if (!s.fields.every((f) => onPage.has(f.name))) break;
      held.push(s);
    }
    return held.length > 1 ? held : [];
  }

  /**
   * Continue on a merged screen: every step's answers are checked first, and nothing is written if any is missing or
   * unusable (the visitor's typed words stay on the redrawn screen). Then each step's fields are answered and the
   * walk goes on to the next, so the log reads as if the steps had been shown one by one (the reducer answers a
   * field only on its own step).
   */
  function answerTogether(steps: readonly CollectStep[], values: Readonly<Record<string, string | number>>, via: Tap['via']): FieldProblem[] | 'stuck' {
    const fields = steps.flatMap((s) => s.fields.map((f) => f.name));
    const bad = fields.flatMap((field): FieldProblem[] => {
      const value = values[field];
      if (value === undefined || value === '') return [{ field, reason: 'required' }];
      const numeric = d.numeric?.has(field) === true && typeof value === 'string' ? Number(value) : value;
      return typeof numeric === 'number' && !Number.isFinite(numeric) ? [{ field, reason: 'invalid' }] : [];
    });
    if (bad.length > 0) return bad;
    for (const [i, s] of steps.entries()) {
      const failed = s.fields.filter((f) => !answer(f.name, values[f.name] ?? '', via)).map((f): FieldProblem => ({ field: f.name, reason: 'invalid' }));
      if (failed.length > 0) return failed;
      const next = steps[i + 1];
      if (next !== undefined && !enter(next.id)) return 'stuck';
    }
    return [];
  }

  /**
   * One of the nearest alternatives of an empty choice (T-742, design-doc §18): the answer of an earlier question is replaced and
   * the read that came up empty runs again, so the tap is one step for the visitor. The log reads as the visitor going back to
   * that question, answering it and moving on (`AlternativeChosen`, then a `StepEntered` for each step on); no screen is drawn
   * for the steps passed through. Where the walk cannot reach the read (an answer is missing), the visitor is left on the
   * question with the new answer and that screen is drawn, as for any move back.
   */
  function alternative(tap: Tap): boolean {
    const [pair, ...more] = Object.entries(tap.values ?? {});
    if (pair === undefined || more.length > 0) return false;
    const [field, raw] = pair;
    const value = d.numeric?.has(field) === true && typeof raw === 'string' ? Number(raw) : raw;
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
    const route = alternativeRoute(store.graph, store.state(), field, value, { hasVault: (k) => vault.has(k) });
    if (route === null) return false;
    const move = (): boolean => store.dispatch({ type: 'AlternativeChosen', field, value, via: tap.via ?? 'touch' }).ok && route.steps.every(enter);
    return route.runs && d.quietly ? d.quietly(move) : move();
  }

  return async (tap) => {
    const name = flowActionName(tap.action as BindingPath);
    if (name === undefined) return false;
    if (name === 'alternative') return alternative(tap);
    if (name === 'choose' && tap.values === undefined) return false; // a choice with no field is not the flow's (a peer's card, D-149)
    // After "We could not check" the visitor asks for one more look: the same reads again, never the write (S-13, R3). The reducer says if now is allowed.
    if (name === CHECK_AGAIN) return enter(RECONCILE);
    const asking = d.teach?.tap(name, tap.values); // the question's own screen: its answer is not a flow field
    if (asking !== undefined) return asking;
    if (name === 'extend') {
      const action = d.extendAction?.() ?? null;
      return action === null ? false : runner.run(action);
    }
    const again = retryOf(name);
    if (again !== undefined) return runner.run(again.action);
    // A merged screen (lean, D-156) answers several steps; any other screen answers the one step it shows.
    const together = name === 'continue' && tap.values !== undefined ? askedTogether() : [];
    if (together.length > 0 && tap.values !== undefined) {
      const { values, via } = tap;
      const done = d.quietly ? d.quietly(() => answerTogether(together, values, via)) : answerTogether(together, values, via);
      if (done === 'stuck') return false;
      if (done.length > 0) return refuse(done);
    } else {
      // A field the visitor emptied is a missing answer; one that cannot be used (not a number) is an invalid one.
      const bad: FieldProblem[] = [];
      for (const [field, value] of Object.entries(tap.values ?? {})) {
        if (value === '') bad.push({ field, reason: 'required' });
        else if (!settle(field, value, tap.via)) bad.push({ field, reason: 'invalid' });
      }
      if (bad.length > 0) return refuse(bad);
    }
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
          ? previousStep(store.graph, store.state(), d.screenStart)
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
