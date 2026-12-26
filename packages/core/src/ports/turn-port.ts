// Conversational turns (S-20). The runtime has NO turn mutex: `streamTurn`/`runTurn` can overlap
// (seams.txt §3.11, C12), and `askVisitor` only queues visitor prompts. So this port owns:
//  - a lock: one turn at a time, FIFO;
//  - a generation counter: events of a turn that was abandoned are dropped;
//  - an abandon timer: a turn silent for PARTNER_ABANDON_MS is let go (S-30 "peer silent"),
//    paused while the visitor has a prompt open, because the runtime's clock pauses then too;
//  - a slow notice: no first output after TURN_SLOW_MS (S-20 "still thinking");
//  - Steward mode only: what the listed sites proposed in a turn (`onProposals`, proposal-capture.ts), so a turn screen can show it.
// ponytail: the runtime has no cancel seam (scratchpad/upstream-turn-cancel.md). An abandoned
// turn keeps running there until its own 90 s deadline; the lock is released at abandon and its
// late events are dropped. History is pushed in one synchronous step at the end of a turn
// (engine.js:615-620), so a late finish cannot interleave inside another turn's entries.
import { faultTurn } from '../debug/shell-faults';
import { NO_SPANS, type Spans } from '../obs/spans';
import { PARTNER_ABANDON_MS, TURN_CIRCUIT_MS, TURN_HISTORY_KEEP, TURN_SLOW_MS } from '../config/thresholds';
import type { AskGauge } from './ask-guards';
import { capturePeerTurns, type PeerTurn, type TraceBus } from './proposal-capture';
import type { Bag, RuntimeEngine, RuntimeStreamEvent, RuntimeTurnStream } from './runtime-engine';

export type TurnOutcome =
  | { readonly status: 'completed'; readonly result: unknown }
  | { readonly status: 'failed' }
  | { readonly status: 'abandoned' };

export interface TurnHandlers {
  /** Called only while this turn is the current one. Events carry model text: render, never log. */
  readonly onEvent?: (event: RuntimeStreamEvent) => void;
  /** No first output from the front agent after TURN_SLOW_MS. */
  readonly onSlow?: () => void;
}

export interface TurnPort {
  run(
    text: string,
    options?: { readonly slyData?: Bag; readonly interaction?: unknown },
    handlers?: TurnHandlers,
  ): Promise<TurnOutcome>;
  /** Add guidance to the running turn. False: no turn is running; start a normal turn instead. */
  steer(text: string): boolean;
  /** Increases on each turn start and each abandon. */
  generation(): number;
  /** True while a turn this port started is running and has not been abandoned (D-79). */
  isCurrent(): boolean;
  /**
   * The visitor lets the running turn go (Esc in the Concierge panel, or a move to another step; flow.md S-20): the same
   * effects as the silence timer. True when a turn this port started was running; otherwise false and nothing changes.
   */
  abandon(): boolean;
  /**
   * Steward mode: called with every turn that ended with proposals from a listed site, in arrival order, whether or not the
   * turn was this port's (the runtime's own chat box starts some). Needs `trace`; without it nothing is ever called. A turn
   * that ended before anyone listened is held for the first listener (the latest one only: a screen shows one), then dropped.
   * A turn the port abandoned is never passed on. Returns how to stop listening. Peer words: render them, never log them (R6).
   */
  onProposals(listener: (turn: PeerTurn) => void): () => void;
  /**
   * Tier T-no-models (flow.md F-10, architecture.md tier table): `on` is true when turns have kept failing for TURN_CIRCUIT_MS with no success
   * between, false at the first success after that or TURN_CIRCUIT_MS later, whichever comes first (while on, the Concierge asks nothing, so
   * time has to close it; the next failure then opens it at once). A listener added while on is told true at once. Returns how to stop.
   * A turn the visitor or the silence timer abandoned counts as neither. Carries no content (R6).
   */
  onUnavailable(listener: (on: boolean) => void): () => void;
}

export interface TurnPortDeps {
  readonly engine: RuntimeEngine;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
  /** The runtime's TraceBus (`boot()` returns it), to collect what peers propose. Absent: `onProposals` never calls. */
  readonly trace?: TraceBus;
  /** Called when a turn is abandoned (S3-15): close any dialog the stale turn left open. */
  readonly onAbandon?: () => void;
  /** The front agent's prompt label ("concierge v3") for the `ss.turn` span; a label the span registry does not hold is dropped there (T-645). */
  readonly prompt?: string;
}

export function createTurnPort({ engine, gauge, spans = NO_SPANS, onAbandon, trace, prompt }: TurnPortDeps): TurnPort {
  const listeners = new Set<(turn: PeerTurn) => void>();
  const tierListeners = new Set<(on: boolean) => void>();
  let failingSince: number | null = null;
  let lastFailure = 0;
  let tierOn = false;
  let tierTimer: ReturnType<typeof setTimeout> | undefined;
  const setTier = (on: boolean): void => {
    clearTimeout(tierTimer);
    if (on === tierOn) return;
    tierOn = on;
    if (on) tierTimer = setTimeout(() => setTier(false), TURN_CIRCUIT_MS); // half open: let one question try again
    for (const listener of [...tierListeners]) tell(listener, on);
  };
  /**
   * VERIFY IN RUNTIME: a proxy 5xx/429 ends the turn with turn.failed (no separate signal); the port cannot tell it from another failure,
   * so only a run of failures that spans TURN_CIRCUIT_MS, each within TURN_CIRCUIT_MS of the one before, opens the tier.
   */
  const noteOutcome = (status: TurnOutcome['status']): void => {
    if (status === 'completed') {
      failingSince = null;
      setTier(false);
    } else if (status === 'failed') {
      const now = Date.now();
      if (failingSince === null || now - lastFailure > TURN_CIRCUIT_MS) failingSince = now;
      lastFailure = now;
      if (now - failingSince >= TURN_CIRCUIT_MS) setTier(true);
    }
  };
  let held: PeerTurn | null = null; // ponytail: the latest turn only; the screen shows one, and a late listener needs no more
  // Listening starts here, at boot: a turn that ends before the page is ready is not lost.
  const capture =
    trace === undefined
      ? undefined
      : capturePeerTurns(trace, (turn) => {
          if (listeners.size === 0) held = turn;
          else for (const listener of [...listeners]) tell(listener, turn);
        });
  let tail: Promise<void> = Promise.resolve();
  let generation = 0;
  let current: { readonly gen: number; readonly stream: RuntimeTurnStream; readonly letGo: () => void } | null = null;

  async function run(
    text: string,
    options: { readonly slyData?: Bag; readonly interaction?: unknown } = {},
    handlers: TurnHandlers = {},
  ): Promise<TurnOutcome> {
    const before = tail;
    let release: () => void = () => undefined;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await before;

    const gen = ++generation;
    const span = spans.start('ss.turn', prompt === undefined ? {} : { prompt }); // set at the start so every way a turn ends keeps it
    let stream: RuntimeTurnStream;
    trimHistory(engine.history);
    try {
      // Proven by tests/e2e/seams.spec.ts (f): streamTurn(text, { slyData, interaction }) returns an AsyncIterable
      // with steer(). VERIFY IN RUNTIME: turn.failed (the other way a stream ends) is untested.
      stream = faultTurn(() => engine.streamTurn(text, options)); // `?ss_fault=turn_throw|turn_late` (debug/shell-faults.ts); otherwise exactly the call
    } catch {
      release();
      noteOutcome('failed');
      span.end({ outcome: 'failed' });
      return { status: 'failed' };
    }

    let settle: (o: TurnOutcome) => void = () => undefined;
    const settled = new Promise<TurnOutcome>((resolve) => {
      settle = resolve;
    });
    let abandonTimer: ReturnType<typeof setTimeout> | undefined;
    /** The silence timer and the visitor's own abandon end the turn the same way. */
    const letGo = (): void => {
      clearTimeout(abandonTimer);
      generation += 1; // from now on this turn is not current
      for (const stop of [() => stream.cancel?.(), () => onAbandon?.(), () => capture?.dropOpen()]) {
        try {
          stop(); // cancel only if this runtime can (the pin cannot); then close the stale dialog
        } catch {
          /* neither may stop the abandon */
        }
      }
      settle({ status: 'abandoned' });
    };
    current = { gen, stream, letGo };
    const arm = (): void => {
      clearTimeout(abandonTimer);
      abandonTimer = setTimeout(() => {
        if (gauge?.busy()) return arm(); // the visitor is deciding, not the peer stalling
        letGo();
      }, PARTNER_ABANDON_MS);
    };
    const slowTimer = setTimeout(() => {
      if (gen === generation) handlers.onSlow?.();
    }, TURN_SLOW_MS);
    arm();

    void (async () => {
      try {
        for await (const event of stream) {
          if (gen !== generation) continue;
          arm();
          if (event.type === 'agent.output.delta') clearTimeout(slowTimer);
          handlers.onEvent?.(event);
          if (event.type === 'turn.completed') settle({ status: 'completed', result: event.result });
          else if (event.type === 'turn.failed') settle({ status: 'failed' });
        }
      } catch {
        /* the runtime rejects the stream after turn.failed; settled below */
      }
      settle({ status: 'failed' }); // no-op when already settled
    })();

    const outcome = await settled;
    clearTimeout(abandonTimer);
    clearTimeout(slowTimer);
    if (current?.gen === gen) current = null;
    release();
    noteOutcome(outcome.status);
    span.end({ outcome: outcome.status });
    return outcome;
  }

  return {
    run,
    steer: (text) => (current && current.gen === generation ? current.stream.steer(text) : false),
    generation: () => generation,
    isCurrent: () => current !== null && current.gen === generation,
    abandon() {
      if (current === null || current.gen !== generation) return false;
      current.letGo();
      return true;
    },
    onProposals(listener) {
      listeners.add(listener);
      if (held !== null) {
        const turn = held;
        held = null;
        tell(listener, turn);
      }
      return () => void listeners.delete(listener);
    },
    onUnavailable(listener) {
      tierListeners.add(listener);
      if (tierOn) tell(listener, true);
      return () => void tierListeners.delete(listener);
    },
  };
}

/**
 * models.md §3.2: the model reads the last four turns only. Trimmed IN PLACE because the runtime hands this very array to the next turn; the kept part
 * starts on a user message (a provider refuses a chat that opens on its own reply). Runs under the port's lock, between turns.
 * VERIFY IN RUNTIME: engine.history is the array the next turn reads (engine.js `history: this.history`); a turn still running keeps its own reference.
 */
function trimHistory(history: { role: string; content: string }[] | undefined): void {
  if (history === undefined) return;
  const extra = history.length - TURN_HISTORY_KEEP;
  if (extra <= 0) return;
  history.splice(0, extra);
  const firstUser = history.findIndex((m) => m.role === 'user');
  history.splice(0, firstUser === -1 ? history.length : firstUser);
}

/** A listener's throw is its own: it does not reach the runtime's trace or another listener. */
function tell<T>(listener: (value: T) => void, value: T): void {
  try {
    listener(value);
  } catch {
    /* the screen is optional; the chat already shows the answer */
  }
}
