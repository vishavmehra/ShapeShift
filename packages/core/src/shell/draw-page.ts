// Draws one checked page of the step on show (architecture §8): builds the ScreenIO the surface needs (text, data, chrome, the tap door) and shows the page down
// the F-03 ladder: the chosen plan, each elite layout the build shipped for this class, the lean page of the same step, then the shell fails open (the caller).
// Split out of site-mode.ts, which keeps the state it reads here as getters: nothing is copied, so a mode switch or a newer screen is seen the moment it happens.
import type { DataStore } from '../data/store';
import { isEmptyChoice } from '../flow/empty-spec';
import type { FlowState, GraphIndex } from '../flow/state';
import type { HoldSpec } from '../layout/spec';
import type { SpanHandle } from '../obs/spans';
import type { CopyText } from '../ports/dialog-presenters';
import type { Derived, FlowGraph, NeedsMap, ScreenPlan, VaultReader } from '../types';
import { showOrFallBack } from './audit-ladder';
import { chromeFor, pausedAction } from './chrome';
import { eliteOffers } from './elite-offers';
import { createIdleWarm } from './idle-warm';
import type { FieldError } from './errors';
import { deriveFor, MODE_PLAIN, type Mode } from './modes';
import type { StayDetails } from './room-details';
import { screenCountOf } from './screen-progress';
import { skeletonHeading } from './skeleton';
import type { SiteModeDeps } from './site-mode-types';
import type { ScreenIO, Tap } from './surface';

export interface DrawDeps {
  readonly d: SiteModeDeps;
  readonly graph: FlowGraph;
  readonly ix: GraphIndex;
  readonly data: DataStore;
  readonly reader: VaultReader;
  readonly details: StayDetails;
  readonly text: () => CopyText;
  readonly state: () => FlowState;
  readonly mode: () => Mode;
  readonly derived: () => Derived;
  readonly needs: () => NeedsMap | undefined;
  readonly pages: () => readonly ScreenPlan[];
  readonly page: () => number;
  readonly stopped: () => boolean;
  readonly generation: () => number;
  /** The hold line the screens carry now, or undefined. */
  readonly hold: () => HoldSpec | undefined;
  /** A press on a drawn screen, through the one door (intent bus): false when it was dropped (stale or busy, D-115, R3). */
  readonly press: (tap: Tap, fresh: () => boolean) => Promise<boolean>;
  /** Another screen takes over from the teach-back question. */
  readonly leaveQuestion: () => void;
}

export type DrawPage = (state: FlowState, mine: number, errors?: readonly FieldError[], redrawn?: { readonly focusAction?: string }, asked?: ScreenPlan) => Promise<void>;

/** The drawing function, and `stop`: drops the idle warm-up that waits (T-535). */
export type DrawPageRun = DrawPage & { readonly stop: () => void };

export function createDrawPage(c: DrawDeps): DrawPageRun {
  const { d } = c;
  const warm = createIdleWarm();

  /** The same step as the lean page (the plainest layout every site has), with the io that goes with it. */
  async function leanOf(state: FlowState, io: ScreenIO): Promise<{ plan: ScreenPlan; io: ScreenIO } | undefined> {
    const step = c.ix.byId.get(state.step);
    const lean = deriveFor('lean', c.needs(), d.siteLocale);
    const hold = c.hold();
    const built = step === undefined ? undefined : await d.screens(step, lean, state, { summary: io.errors !== undefined, details: c.details, ...(hold ? { hold } : {}), ...(isEmptyChoice(step, c.data) ? { empty: true } : {}) });
    const plan = built?.ok === true ? built.pages[Math.min(c.page(), built.pages.length - 1)] : undefined;
    return plan === undefined ? undefined : { plan, io: { ...io, derived: lean, plain: MODE_PLAIN.lean } };
  }

  /** The next screen's words, resolved into the surface's store ahead of its draw. A failure changes nothing: the screen resolves its own words. */
  function primeNext(from: string, derived: Derived, plain: boolean, fresh: () => boolean): void {
    if (!fresh()) return;
    try {
      const keys = d.screens.nextKeys?.(from, derived);
      if (keys !== undefined && keys.length > 0) d.surface.prime?.(keys, { locale: derived.tokens.locale, plain });
    } catch {
      // an optimisation only: nothing is shown differently when it does not run
    }
  }

  const drawPage: DrawPage = async (state, mine, errors, redrawn, asked) => {
    const plan = asked ?? c.pages()[c.page()];
    if (plan === undefined) return;
    warm.cancel(); // a newer screen: what waited for the last one is no longer the next step's
    if (asked === undefined) c.leaveQuestion();
    const fresh = (): boolean => !c.stopped() && mine === c.generation();
    const derived = c.derived();
    let committed = false;
    const io: ScreenIO = {
      text: c.text(),
      data: c.data,
      vault: c.reader,
      derived,
      plain: MODE_PLAIN[c.mode()],
      ...(errors !== undefined && errors.length > 0 ? { errors } : {}),
      ...(redrawn === undefined ? {} : { redraw: redrawn }),
      answers: state.answers,
      isCurrent: fresh,
      // "Ask someone I trust" shares one summary of the whole step, so it is given every page of a split step (b6b R1: strings-free plans, nothing private moves; personal lines stay out, R6).
      chrome: {
        ...chromeFor(c.graph, state, state.step, c.mode(), { counted: asked === undefined, screens: screenCountOf(d.screens, derived), unsure: pausedAction(c.ix, c.state()) }),
        ...(asked === undefined && c.pages().length > 1 ? { summary: c.pages() } : {}),
      },
      committed: (screen) => {
        committed = true;
        if (!c.stopped()) d.onScreen?.({ step: state.step, locale: derived.tokens.locale, plan: screen.plan, source: screen.source, ...(screen.gate ? { gate: screen.gate } : {}) });
      },
      // D-115: a press on a screen that has been replaced, or while an earlier press is still being answered
      // (its confirm, receipt or reconcile), is dropped here. It is never queued: R3.
      onTap: (tap) => c.press(tap, fresh),
    };
    const span: SpanHandle<'ss.screen'> = d.spans.start('ss.screen', { step: state.step, class: derived.classId, source: plan.source });
    d.onScreenStart?.();
    // performance.md 4.2: the heading shows within SKELETON_AFTER_MS while the screen is laid out and audited live; the ladder is one build, so one skeleton (shell/skeleton.ts).
    const endSkeleton = d.surface.skeleton?.begin(skeletonHeading(plan, c.text()));
    try {
      // F-03: a refused screen is tried again as each elite layout the build shipped for this class, then as the lean page of the same step, before the shell fails open. Not for the teach-back question.
      const step = c.ix.byId.get(state.step);
      const plain = asked === undefined && io.errors === undefined && c.hold() === undefined && (step === undefined || !isEmptyChoice(step, c.data));
      await showOrFallBack(
        plan,
        io,
        async () => (asked !== undefined || c.mode() === 'lean' ? undefined : await leanOf(state, io)),
        (p, i) => d.surface.show(p, i),
        () => eliteOffers({ screens: d.screens, step, derived, state, pages: c.pages(), page: c.page(), io, plain }),
      );
      // T-535: the screen is on show; while the page is idle, resolve the words of the screen the visitor most likely sees next. Nothing is built, fetched or asked of a model.
      if (committed && asked === undefined) warm.schedule(() => primeNext(state.step, derived, io.plain, fresh));
    } finally {
      endSkeleton?.(committed, fresh());
      span.end();
    }
  };
  return Object.assign(drawPage, { stop: warm.cancel });
}
