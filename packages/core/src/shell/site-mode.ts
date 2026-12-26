// Site mode: one FlowStore, one pipeline per screen, taps back into the store (architecture §8).
//   state -> step to checked plans (ScreenSource) -> Surface.show (render, audit, commit, focus h1)
//   tap   -> FlowStore events -> runner -> ports (confirmed once, D-47) -> receipt -> FlowStore
// No model is called from here (R2). A mode switch applies the preset, derives, sets the tokens on
// the render root and builds the current step again. If a screen cannot be built the shell stops and
// calls `onFailOpen`, so the original page stays usable (technical-doc §7.7).
import { createDataStore } from '../data/store';
import { isEmptyChoice } from '../flow/empty-spec';
import type { HoldView } from '../flow/hold-watch';
import { refusalKey } from '../flow/reasons';
import { RECONCILE, indexGraph, type FlowState } from '../flow/state';
import { openFlowStore } from './flow-log';
import { undoSucceeded } from './undone';
import { createIntentBus } from '../input/intent-bus';
import type { CopyText } from '../ports/dialog-presenters';
import type { Derived, FlowStep, ScreenPlan, SsError, StepId } from '../types';
import { vaultReader } from '../ports/direct-action-port';
import { createRunner } from './actions';
import { createDrawPage } from './draw-page';
import { createStayDetails } from './room-details';
import { pausedAction } from './chrome';
import { createHoldAlerts, createHoldWatcher, staleStatus } from './hold';
import { MODE_PRESET, applyLook, applyTokens, deriveFor, type Mode } from './modes';
import type { ScreenSource } from './surface';
import { describeProblems, type FieldProblem } from './errors';
import type { SiteMode, SiteModeDeps } from './site-mode-types';
import { FAIL_OPEN_KEY, failedKeyOf, statusKey } from './status-line';
import { createTapHandler } from './taps';
import { createTeachBackRun } from './teachback-run';

export type { SiteMode, SiteModeDeps } from './site-mode-types';

export function startSiteMode(d: SiteModeDeps): SiteMode {
  const reads = new Set(d.contracts.filter((c) => c.effect === 'read').map((c) => c.name));
  const { store, restored, detach: stopSaving } = openFlowStore(d.graph, d.storeDeps, d.flowLog, { reads, hasVault: (k) => d.vault.has(k) });
  const data = d.data ?? createDataStore();
  const ix = indexGraph(d.graph);
  const runner = createRunner({ store, contracts: d.contracts, queue: d.queue, data, onWait: (key) => void (d.visitorBusy?.() !== true && d.surface.status(text()(key) ?? null)) });
  const reader = vaultReader(d.vault);
  const details = createStayDetails({ graph: d.graph, contracts: d.contracts, queue: d.queue, data });
  let mode: Mode = d.mode ?? 'lean';
  let needs = d.needs; // setMode may bring new measured values; every later render uses them
  let derived: Derived = deriveFor(mode, needs, d.siteLocale);
  let pages: readonly ScreenPlan[] = [];
  let page = 0;
  let shownStep: string | null = null;
  /** The step whose pages `pages` holds. `shownStep` is cleared while a question stands in for the screen; this is not. */
  let pageStep: string | null = null;
  let generation = 0;
  /**
   * The info step whose read is still on its way. It is drawn from what that read returned on this visit, so it
   * waits (the status line says "working") and never draws a screen with a value missing or the room of an earlier visit.
   */
  let awaiting: StepId | null = null;
  /** The expiry the shown screen's status line says; null when it carries no hold (D-145b). */
  let drawnExpiry: number | null = null;
  let stopped = false;
  /** One Continue on a merged screen walks several steps; none of those in between gets a screen (D-156). */
  let quiet = false;
  const pending = new Set<Promise<unknown>>();

  const track = (p: Promise<unknown>): void => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };
  const failOpen = (errors: readonly SsError[]): void => {
    stopped = true;
    d.surface.status(null);
    d.surface.showOriginal();
    // Say why the page changed, from core copy, so it holds for any host (B-072); the surface clears the alert on showOriginal, so this comes after.
    const words = text()(FAIL_OPEN_KEY);
    if (words !== undefined) d.surface.alert(words);
    d.onFailOpen?.(errors);
  };
  const text = (): CopyText => d.copyFor(derived.tokens.locale);

  function showStatus(s: FlowState): void {
    const key = statusKey(s, ix, () => failedKeyOf(runner.failure(), (k) => text()(k) !== undefined));
    d.surface.status(key === null ? null : (text()(key) ?? null));
  }

  const drawPage = createDrawPage({
    d,
    graph: d.graph,
    ix,
    data,
    reader,
    details,
    text,
    state: () => store.state(),
    mode: () => mode,
    derived: () => derived,
    needs: () => needs,
    pages: () => pages,
    page: () => page,
    stopped: () => stopped,
    generation: () => generation,
    hold: () => holdWatch.spec(),
    press: (tap, fresh) => {
      const r = bus.submit(tap, fresh);
      return r.ok ? r.done : Promise.resolve(false);
    },
    leaveQuestion: () => teach?.reset(),
  });

  /** The step whose screen is on show: the state's own step, or the review that stays while the outcome is unknown (S-13, B-129). */
  const shownOf = (s: FlowState): StepId => {
    const paused = pausedAction(ix, s);
    return (paused === null ? undefined : ix.reviewFor.get(paused)) ?? s.step;
  };

  /** Build and draw the step's screen, unless a newer request or another step has taken over. */
  async function present(back?: { readonly focusAction?: string }): Promise<void> {
    const state = store.state();
    const step = ix.byId.get(shownOf(state));
    if (step !== undefined && d.screens.skips?.(step.id, derived) === true) return; // the page before it stays, and stays current (D-156)
    const mine = ++generation;
    if (!step || step.id === awaiting) return;
    const built = await buildPages(step, state, false);
    if (stopped || mine !== generation) return;
    if (!built.ok) return failOpen(built.errors);
    pages = built.pages;
    // `back` is the same step drawn again after a decline: the page the visitor was on stays (the Book button is on the last page), and focus returns to that button.
    page = back !== undefined && step.id === pageStep ? Math.min(page, pages.length - 1) : 0;
    pageStep = step.id;
    shownStep = step.id;
    await drawPage(step.id === state.step ? state : { ...state, step: step.id }, mine, undefined, back?.focusAction === undefined ? undefined : { focusAction: back.focusAction });
  }

  /** The step's checked pages, with the hold's status line and More time while a hold can be extended (D-113). */
  function buildPages(step: FlowStep, state: FlowState, summary: boolean): ReturnType<ScreenSource> {
    const hold = holdWatch.spec();
    drawnExpiry = hold === undefined ? null : holdWatch.view().expiresAtMs;
    return d.screens(step, derived, state, { summary, details, ...(hold ? { hold } : {}), ...(isEmptyChoice(step, data) ? { empty: true } : {}) });
  }

  // Steps with no screen of their own (read, write, irreversible) keep the screen before them; one-step gives the write its own.
  const hasScreen = (s: FlowState): boolean => {
    if (pausedAction(ix, s) !== null) return true; // "We could not check": the review stays, with its Book paused (B-129)
    const kind = ix.byId.get(s.step)?.kind;
    const plain = kind !== 'read' && kind !== 'write' && kind !== 'irreversible';
    return (plain || (kind === 'write' && d.screens.owns?.(s.step, derived) === true)) && s.step !== RECONCILE && d.screens.skips?.(s.step, derived) !== true;
  };

  /**
   * The same page of the same step again, keeping what was typed: after a refused press with its error summary
   * (D-129), or after More time with focus kept on its button (D-145b). False: nothing was drawn, so nothing took focus.
   */
  async function redraw(o: { problems?: readonly FieldProblem[]; focusAction?: string }): Promise<boolean> {
    const state = store.state();
    const step = ix.byId.get(state.step);
    if (!step || !hasScreen(state) || step.id === awaiting) return false;
    const mine = ++generation;
    const built = await buildPages(step, state, o.problems !== undefined);
    if (stopped || mine !== generation) return true; // a newer screen has taken over
    if (!built.ok) return (failOpen(built.errors), true);
    pages = built.pages;
    page = Math.min(page, pages.length - 1);
    const plan = pages[page];
    if (plan === undefined) return false;
    await drawPage(state, mine, o.problems && describeProblems(o.problems, plan, (k, v) => text()(k, v)), o.focusAction === undefined ? {} : { focusAction: o.focusAction });
    return true;
  }
  // One-step: a question about the fact comes before the irreversible action's dialog (teachback-run.ts); it is no step's screen, so the review is drawn again after a decline.
  const teach = d.teachBack === undefined ? undefined : createTeachBackRun({ spec: d.teachBack, screens: d.screens, data, mode: () => mode, derived: () => derived, at: () => store.state().step, draw: (plan) => ((shownStep = null), drawPage(store.state(), ++generation, undefined, undefined, plan)), fail: failOpen, leave: () => track(redraw({}).catch((e: unknown) => fail(e))) });
  const taps = createTapHandler({
    store,
    pageFields: () => pages[page]?.nodes.flatMap((n) => (n.bind?.field === undefined ? [] : [n.bind.field])) ?? [],
    screenStart: (id) => d.screens.startOf?.(id, derived) ?? id,
    settled: () => idle(),
    quietly: (move) => {
      quiet = true;
      try {
        return move();
      } finally {
        quiet = false;
      }
    },
    // A refusal is said in the status line only when no screen was drawn with its error summary: where the summary took focus, that move is the announcement (S-14, B-071).
    refused: (problems) => track(redraw({ problems }).then((drawn) => { const key = drawn ? null : refusalKey(problems); if (key !== null) d.surface.status(text()(key) ?? null); }).catch((e: unknown) => fail(e))),
    extendAction: () => holdWatch.view().extend,
    vault: d.vault,
    runner,
    ...(d.spec ? { spec: d.spec } : {}),
    ...(d.numeric ? { numeric: d.numeric } : {}),
    ...(teach ? { teach } : {}),
    nextPage: () => {
      page = Math.min(page + 1, pages.length - 1);
      const state = store.state();
      track(drawPage(state, ++generation).catch((e: unknown) => fail(e)));
    },
  });

  const bus = createIntentBus({
    sink: taps,
    ...(d.targets ? { targets: d.targets } : {}),
    ...(d.other ? { other: d.other } : {}),
  });

  function fail(e: unknown): void {
    failOpen([{ code: 'CONFIG', detail: e instanceof Error ? e.name : 'error', at: 'shell.site-mode' }]);
  }

  const holdAlerts = createHoldAlerts({ text, alert: (words) => d.surface.alert(words), wayOut: (stepId) => void store.dispatch({ type: 'StepEntered', stepId }) });

  /** The hold watch looked (D-145): the alert (hold.ts), then the same page again after More time. */
  function onHold(view: HoldView): void {
    holdAlerts(view);
    const s = store.state();
    if (staleStatus(view, drawnExpiry, s) && s.step === shownStep && awaiting === null && hasScreen(s)) {
      track(redraw({ focusAction: 'extend' }).catch(fail));
    }
  }
  const holdWatch = createHoldWatcher({
    graph: d.graph,
    store,
    data,
    now: d.now ?? Date.now,
    onView: onHold,
    ...(d.onVisible ? { onVisible: d.onVisible } : {}),
  });

  /** The read of an info step has settled: draw the step if it has what it shows, else fail open. */
  async function loaded(id: StepId): Promise<void> {
    if (stopped || awaiting !== id) return;
    awaiting = null;
    const state = store.state();
    const step = ix.byId.get(id);
    if (state.step !== id || step?.kind !== 'info') return; // the visitor moved on meanwhile
    if (state.receipts[step.data_from]?.status !== 'succeeded' || data.get(step.data_from) === undefined) {
      return failOpen([{ code: 'CONFIG', detail: 'info step has no data', at: 'shell.site-mode' }]);
    }
    await present();
  }

  /** A step was entered (or the flow began on it): its entry runs, and an info step waits for that read. */
  function entered(state: FlowState): void {
    const step = ix.byId.get(state.step);
    const wait = step?.kind === 'info' ? step.id : null;
    awaiting = wait;
    track(runner.onEntry().then(() => (wait === null ? undefined : loaded(wait))).catch(fail));
  }

  const unsubscribe = store.subscribe((state, event) => {
    if (stopped) return;
    showStatus(state);
    if (event.type === 'StepEntered') entered(state);
    // The reducer returns to the last step before the write; a page that holds several steps starts earlier (lean's room page), so go to its start, as Back does (S-11).
    const start = undoSucceeded(ix, state, event) ? (d.screens.startOf?.(state.step, derived) ?? state.step) : state.step;
    if (start !== state.step) queueMicrotask(() => void (!stopped && store.dispatch({ type: 'StepEntered', stepId: start })));
    // A step is built again when it is entered, when the reducer moves the visitor back (a declined booking returns to the review) without entering it,
    // after an Undo that succeeded (the page may show the same step as before: lean's room page, S-11),
    // and when a reconcile says the booking is not there: the review is drawn again so focus goes to its h1 with the notice (S-13, §14).
    if (!quiet && hasScreen(state) && (event.type === 'StepEntered' || event.type === 'ReconcileResult' || undoSucceeded(ix, state, event) || shownOf(state) !== shownStep)) {
      const declined = event.type !== 'StepEntered' && event.type !== 'ReconcileResult' && state.notice === 'declined';
      const action = declined ? [...ix.reviewFor].find(([, review]) => review === state.step)?.[0] : undefined;
      // A new screen starts with an empty status line, so the verdict of a reconcile is said again once it is on show (S-13).
      track(present(declined ? (action === undefined ? {} : { focusAction: action }) : undefined).then(() => (event.type === 'ReconcileResult' ? showStatus(store.state()) : undefined)).catch(fail));
    }
  });

  applyTokens(d.surface.root, mode, derived);
  if (d.surface.page) applyLook(d.surface.page, mode, derived); // outside #ss-root too: the strips and the site's panels follow the mode (T-721)
  // The log opens with the first step, before we subscribed. A flow may begin on a read (the listing trips flow): that
  // step has no screen, so nothing is drawn until the flow reaches one.
  const begin = (): void => {
    entered(store.state());
    if (hasScreen(store.state())) track(present().catch(fail));
  };
  // A restored tab (F-08) first runs again the reads it had run, so the screens have their data.
  if (restored) track(runner.refill().then(begin, fail));
  else begin();

  const idle = async (): Promise<void> => {
    while (pending.size > 0) await Promise.allSettled([...pending]);
  };

  return {
    store,
    bus,
    data,
    idle,
    mode: () => mode,
    locale: () => derived.tokens.locale,
    look: (target) => applyLook(target, mode, derived),
    async setMode(next, nextNeeds) {
      mode = next;
      store.dispatch({ type: 'ModeChanged', preset: MODE_PRESET[next] });
      derived = deriveFor(next, (needs = nextNeeds ?? needs), d.siteLocale);
      applyTokens(d.surface.root, next, derived);
      if (d.surface.page) applyLook(d.surface.page, next, derived);
      showStatus(store.state());
      if (hasScreen(store.state())) track(present().catch(fail));
      await idle();
    },
    stop() {
      stopped = true;
      holdWatch.stop();
      drawPage.stop();
      d.surface.alert(null);
      unsubscribe();
      stopSaving();
    },
  };
}
