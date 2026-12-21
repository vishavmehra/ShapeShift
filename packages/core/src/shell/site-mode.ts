// Site mode: one FlowStore, one pipeline per screen, taps back into the store (architecture §8).
//   state -> step to checked plans (ScreenSource) -> Surface.show (render, audit, commit, focus h1)
//   tap   -> FlowStore events -> runner -> ports (confirmed once, D-47) -> receipt -> FlowStore
// No model is called from here (R2). A mode switch applies the preset, derives, sets the tokens on
// the render root and builds the current step again. If a screen cannot be built the shell stops and
// calls `onFailOpen`, so the original page stays usable (technical-doc §7.7).
import { createDataStore, type DataStore } from '../data/store';
import type { SpecCopy } from '../flow/step-spec';
import { RECONCILE, indexGraph, type FlowState } from '../flow/state';
import { createFlowStore, type FlowStore, type FlowStoreDeps } from '../flow/store';
import { createIntentBus, type IntentBus, type OtherIntent, type Targets } from '../input/intent-bus';
import type { SpanHandle, Spans } from '../obs/spans';
import type { ActionQueue } from '../ports/action-queue';
import type { CopyText } from '../ports/dialog-presenters';
import type { ActionContract, Derived, FlowGraph, InputModality, NeedsMap, ScreenPlan, SsError, StepId } from '../types';
import type { Vault } from '../vault/vault';
import { createRunner } from './actions';
import { MODE_PLAIN, MODE_PRESET, applyLook, applyTokens, deriveFor, type Mode } from './modes';
import type { RenderRoot, ScreenIO, ScreenSource, Surface } from './surface';
import { describeProblems, type FieldError, type FieldProblem } from './errors';
import { createTapHandler } from './taps';

export interface SiteModeDeps {
  readonly graph: FlowGraph;
  readonly contracts: readonly ActionContract[];
  readonly queue: ActionQueue;
  readonly spans: Spans;
  readonly vault: Vault;
  readonly surface: Surface;
  readonly screens: ScreenSource;
  /** Copy key to SafeText for a locale (`createCopyText` over the loaded table and glossary). */
  readonly copyFor: (locale: string) => CopyText;
  readonly mode?: Mode;
  /** The site spec: it maps a review group to the step that owns it (D-75). */
  readonly spec?: SpecCopy;
  /** Fields whose value an action wants as a number. */
  readonly numeric?: ReadonlySet<string>;
  /** Measured needs (calibration) layered under the mode's preset. */
  readonly needs?: NeedsMap;
  readonly siteLocale?: string;
  readonly data?: DataStore;
  readonly storeDeps?: FlowStoreDeps;
  readonly onFailOpen?: (errors: readonly SsError[]) => void;
  /** What the shown screen offers an intent to press (`domTargets(root)` in the browser). */
  readonly targets?: Targets;
  /** Intents that are not a press (help, repeat, free speech). The text of `say` goes only to a port that asks consent first. */
  readonly other?: (intent: OtherIntent, via: InputModality) => void;
}

export interface SiteMode {
  readonly store: FlowStore;
  /** The one door for every press (D-115): keyboard, voice, head, switch and touch all come through it. */
  readonly bus: IntentBus;
  readonly data: DataStore;
  mode(): Mode;
  /** The current mode's look (target size, text scale, theme, motion) on another element, such as the dialog. */
  look(target: RenderRoot): void;
  /** The preset, derive, tokens, then the current step again. Focus lands on its h1. */
  setMode(mode: Mode): Promise<void>;
  /** Resolves when no screen is being built and no action is running. */
  idle(): Promise<void>;
  stop(): void;
}

/** Generic status lines (core copy). A site may add `status.reason.<CODE>` keys for its own refusals; its `reason.<CODE>` keys are written for the assistant and are never shown here. */
const STATUS = {
  running: 'status.working',
  reconciling: 'status.checking',
  still_unknown: 'status.unknown',
  failed: 'status.failed',
  declined: 'status.declined',
  not_found: 'status.not_found',
} as const;

export function startSiteMode(d: SiteModeDeps): SiteMode {
  const store = createFlowStore(d.graph, d.storeDeps);
  const data = d.data ?? createDataStore();
  const ix = indexGraph(d.graph);
  const runner = createRunner({ store, contracts: d.contracts, queue: d.queue, data });
  let mode: Mode = d.mode ?? 'lean';
  let derived: Derived = deriveFor(mode, d.needs, d.siteLocale);
  let pages: readonly ScreenPlan[] = [];
  let page = 0;
  let shownStep: string | null = null;
  let generation = 0;
  /**
   * The info step whose read is still on its way. It is drawn from what that read returned on this visit, so it
   * waits (the status line says "working") and never draws a screen with a value missing or the room of an earlier visit.
   */
  let awaiting: StepId | null = null;
  let stopped = false;
  const pending = new Set<Promise<unknown>>();

  const track = (p: Promise<unknown>): void => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };
  const failOpen = (errors: readonly SsError[]): void => {
    stopped = true;
    d.surface.status(null);
    d.surface.showOriginal();
    d.onFailOpen?.(errors);
  };
  const text = (): CopyText => d.copyFor(derived.tokens.locale);

  /** The failure line: the site's own `status.reason.<CODE>` if it has one for the last refusal, else the generic one. */
  function failedKey(): string {
    const code = runner.failure();
    return code !== undefined && text()(`status.reason.${code}`) !== undefined ? `status.reason.${code}` : STATUS.failed;
  }
  /** A refused or failed undo or extend leaves the flow where it was (flow/reducer), so the receipt is what says it failed. */
  function sideFailed(s: FlowState): boolean {
    const at = ix.byId.get(s.step);
    return at?.kind === 'write' && [at.undo, at.extend].some((a) => a !== undefined && s.receipts[a]?.status === 'error');
  }
  function statusKey(s: FlowState): string | null {
    if (s.phase === 'failed') return failedKey();
    if (s.phase === 'running') return STATUS.running;
    if (s.phase === 'reconciling') return STATUS.reconciling;
    if (s.phase === 'still_unknown') return STATUS.still_unknown;
    if (s.phase === 'collecting' && sideFailed(s)) return failedKey();
    return s.notice === null ? null : STATUS[s.notice];
  }
  function showStatus(s: FlowState): void {
    const key = statusKey(s);
    d.surface.status(key === null ? null : (text()(key) ?? null));
  }

  async function drawPage(state: FlowState, mine: number, errors?: readonly FieldError[]): Promise<void> {
    const plan = pages[page];
    if (plan === undefined) return;
    const fresh = (): boolean => !stopped && mine === generation;
    const io: ScreenIO = {
      text: text(),
      data,
      derived,
      plain: MODE_PLAIN[mode],
      ...(errors !== undefined && errors.length > 0 ? { errors } : {}),
      answers: state.answers,
      isCurrent: fresh,
      // D-115: a press on a screen that has been replaced, or while an earlier press is still being answered
      // (its confirm, receipt or reconcile), is dropped here. It is never queued: R3.
      onTap: (tap) => {
        const r = bus.submit(tap, fresh);
        return r.ok ? r.done : Promise.resolve(false);
      },
    };
    const span: SpanHandle<'ss.screen'> = d.spans.start('ss.screen', { step: state.step, class: derived.classId, source: plan.source });
    try {
      await d.surface.show(plan, io);
    } finally {
      span.end();
    }
  }

  /** Build and draw the step's screen, unless a newer request or another step has taken over. */
  async function present(): Promise<void> {
    const state = store.state();
    const step = ix.byId.get(state.step);
    const mine = ++generation;
    if (!step || state.step === RECONCILE || step.id === awaiting) return;
    const built = await d.screens(step, derived, state);
    if (stopped || mine !== generation) return;
    if (!built.ok) return failOpen(built.errors);
    pages = built.pages;
    page = 0;
    shownStep = step.id;
    await drawPage(state, mine);
  }

  // Steps with no screen of their own (read, write, irreversible) keep the screen before them.
  const hasScreen = (s: FlowState): boolean => {
    const kind = ix.byId.get(s.step)?.kind;
    return kind !== 'read' && kind !== 'write' && kind !== 'irreversible' && s.step !== RECONCILE;
  };

  /** A press was refused for want of answers: the same page again, with its error summary (D-129). */
  async function showProblems(problems: readonly FieldProblem[]): Promise<void> {
    const state = store.state();
    const step = ix.byId.get(state.step);
    if (!step || !hasScreen(state)) return;
    const mine = ++generation;
    const built = await d.screens(step, derived, state, true);
    if (stopped || mine !== generation) return;
    if (!built.ok) return failOpen(built.errors);
    pages = built.pages;
    page = Math.min(page, pages.length - 1);
    const plan = pages[page];
    if (plan === undefined) return;
    await drawPage(state, mine, describeProblems(problems, plan, (k, v) => text()(k, v)));
  }
  const taps = createTapHandler({
    store,
    pageFields: () => pages[page]?.nodes.flatMap((n) => (n.bind?.field === undefined ? [] : [n.bind.field])) ?? [],
    refused: (problems) => track(showProblems(problems).catch((e: unknown) => fail(e))),
    vault: d.vault,
    runner,
    ...(d.spec ? { spec: d.spec } : {}),
    ...(d.numeric ? { numeric: d.numeric } : {}),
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

  const unsubscribe = store.subscribe((state, event) => {
    if (stopped) return;
    showStatus(state);
    if (event.type === 'StepEntered') {
      const entered = ix.byId.get(state.step);
      const wait = entered?.kind === 'info' ? entered.id : null;
      awaiting = wait;
      track(runner.onEntry().then(() => (wait === null ? undefined : loaded(wait))).catch(fail));
    }
    // A step is built again when it is entered, and when the reducer moves the visitor back (a
    // declined booking returns to the review) without entering it.
    if (hasScreen(state) && (event.type === 'StepEntered' || state.step !== shownStep)) {
      track(present().catch(fail));
    }
  });

  applyTokens(d.surface.root, mode, derived);
  track(runner.onEntry().catch(fail)); // the log opens with the first step, before we subscribed
  track(present().catch(fail));

  const idle = async (): Promise<void> => {
    while (pending.size > 0) await Promise.allSettled([...pending]);
  };

  return {
    store,
    bus,
    data,
    idle,
    mode: () => mode,
    look: (target) => applyLook(target, mode, derived),
    async setMode(next) {
      mode = next;
      store.dispatch({ type: 'ModeChanged', preset: MODE_PRESET[next] });
      derived = deriveFor(next, d.needs, d.siteLocale);
      applyTokens(d.surface.root, next, derived);
      showStatus(store.state());
      if (hasScreen(store.state())) track(present().catch(fail));
      await idle();
    },
    stop() {
      stopped = true;
      unsubscribe();
    },
  };
}
