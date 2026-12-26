// The hold warning's shell side (WCAG 2.2.1 Timing Adjustable, flow.md S-54, D-109, D-113, D-117, D-145).
// `flow/hold-watch.ts` is the model: pure, it says which phase the live hold is in and when to look again.
// This file owns what the model cannot: the one timer, the clock, the triggers (every FlowStore change, every
// DataStore put, the timer, the tab coming back) and the plan's hold nodes. It never touches the DOM, never
// moves focus and never calls a model (R2). The alert text and the screen redraw are the caller's (site-mode).
import { holdExpired } from '../flow/hold-timer';
import { NO_HOLD_WATCH, readHoldExpiry, watchHold, type HoldView, type HoldWatchState } from '../flow/hold-watch';
import type { FlowState } from '../flow/state';
import type { FlowStore } from '../flow/store';
import type { DataStore } from '../data/store';
import type { HoldSpec } from '../layout/spec';
import type { CopyText } from '../ports/dialog-presenters';
import type { BindingPath, CopyKey, FlowGraph, SafeText, StepId } from '../types';

/** Copy keys of the hold's status line and its More time button (the site's copy file). */
export const HOLD_KEYS = { status: 'hold.until', more: 'hold.more', warning: 'hold.warning', warningOne: 'hold.warning.one', ended: 'hold.ended' } as const;
/** The intent the button binds (D-113): the shell runs the hold step's extend action for it. */
export const EXTEND_INTENT = '$flow.extend' as BindingPath;

/** Nothing live yet: what `view()` says before the first look. */
const IDLE: HoldView = { phase: 'none', expiresAtMs: null, msLeft: null, alert: null, extend: null, wayOut: null, nextInMs: null };

/** The copy key and values of the assertive words for an alert: the minutes left (at least one), or that the hold ended. */
export function alertWords(kind: 'warning' | 'expired', view: HoldView): { readonly key: string; readonly values: Readonly<Record<string, number>> } {
  const minutes = Math.max(1, Math.ceil((view.msLeft ?? 0) / 60_000));
  if (kind === 'expired') return { key: HOLD_KEYS.ended, values: {} };
  return { key: minutes === 1 ? HOLD_KEYS.warningOne : HOLD_KEYS.warning, values: { minutes } };
}

/**
 * The assertive region's side of the hold watch (D-145, D-117): one alert per arming, the way out at expiry, and the old words cleared once they stop
 * being true. Returns what to call with each look. `text` is the copy lookup for the language on show, `alert` writes the region (copy keys only), and
 * `wayOut` enters the step the expiry sends the visitor to (a screen change: focus goes to its h1, and the alert is the one "hold ended").
 */
export function createHoldAlerts(d: { readonly text: () => CopyText; readonly alert: (words: SafeText | null) => void; readonly wayOut: (step: StepId) => void }): (view: HoldView) => void {
  let said: 'warning' | 'expired' | null = null;
  const raise = (kind: 'warning' | 'expired', view: HoldView): void => {
    const { key, values } = alertWords(kind, view);
    const words = d.text()(key, values);
    if (words === undefined) return;
    d.alert(words);
    said = kind;
  };
  return (view) => {
    if (view.alert === 'warning') raise('warning', view);
    else if (view.alert === 'expired') {
      raise('expired', view);
      if (view.wayOut !== null) d.wayOut(view.wayOut);
    } else if (said !== null && (view.phase === 'live' || (said === 'warning' && view.phase !== 'warning'))) {
      d.alert(null); // extended, or booking began: the old words are no longer true
      said = null;
    }
  };
}

/** The same page should be drawn again: More time moved the expiry the shown status line says, and nothing else is in flight (D-145b). */
export function staleStatus(view: HoldView, drawnExpiry: number | null, flow: FlowState): boolean {
  return drawnExpiry !== null && view.extend !== null && view.expiresAtMs !== drawnExpiry && flow.phase === 'collecting';
}

export interface HoldWatcher {
  /** The newest look. */
  view(): HoldView;
  /** The plan's status line and More time button while a hold can be extended, else none (D-113, D-145a). */
  spec(): HoldSpec | undefined;
  /** Look now (a site called this after something outside the store changed). */
  look(): void;
  stop(): void;
}

export interface HoldWatcherDeps {
  readonly graph: FlowGraph;
  readonly store: FlowStore;
  readonly data: DataStore;
  readonly now: () => number;
  /** After every look: `view` is the new one, `prev` the one before it. */
  readonly onView: (view: HoldView, prev: HoldView) => void;
  /** The tab coming back to the foreground: a sleeping tab's timer may be late. Returns the way to stop listening. */
  readonly onVisible?: (look: () => void) => () => void;
}

/** The ceiling of one `setTimeout`; a hold is minutes long, so this never bites. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The status line shows the newest `expiresAt`: the extend action's when it was the last to write one,
 * else the hold's own (a stale time is a fidelity bug, D-145a).
 */
function expiryPath(graph: FlowGraph, data: DataStore, extend: string): BindingPath | undefined {
  const write = graph.steps.find((s) => s.kind === 'write' && s.extend === extend);
  if (write?.kind !== 'write') return undefined;
  const newest = data.find('expiresAt');
  const extended = data.at(`${extend}.expiresAt`);
  return `$data.${extended !== undefined && extended === newest ? extend : write.action}.expiresAt` as BindingPath;
}

export function createHoldWatcher(d: HoldWatcherDeps): HoldWatcher {
  let state: HoldWatchState = NO_HOLD_WATCH;
  let view: HoldView = IDLE;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function look(): void {
    if (stopped) return;
    const next = watchHold(state, { graph: d.graph, flow: d.store.state(), expiresAtMs: readHoldExpiry(d.data), nowMs: d.now() });
    state = next.state;
    const prev = view;
    view = next.view;
    clearTimeout(timer);
    timer = view.nextInMs === null ? undefined : setTimeout(look, Math.min(Math.max(view.nextInMs, 0), MAX_TIMER_MS));
    d.onView(view, prev);
  }

  const offStore = d.store.subscribe(look);
  const offData = d.data.subscribe(look);
  const offVisible = d.onVisible?.(look);
  look();

  return {
    view: () => view,
    spec() {
      if (view.extend === null || view.expiresAtMs === null || holdExpired(view.expiresAtMs, d.now())) return undefined;
      const path = expiryPath(d.graph, d.data, view.extend);
      if (path === undefined) return undefined;
      return {
        status: { text: HOLD_KEYS.status as CopyKey, params: { D1: path } },
        more: { label: HOLD_KEYS.more as CopyKey, action: EXTEND_INTENT },
      };
    },
    look,
    stop() {
      stopped = true;
      clearTimeout(timer);
      offStore();
      offData();
      offVisible?.();
    },
  };
}
