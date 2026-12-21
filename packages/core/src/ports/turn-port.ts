// Conversational turns (S-20). The runtime has NO turn mutex: `streamTurn`/`runTurn` can overlap
// (seams.txt §3.11, C12), and `askVisitor` only queues visitor prompts. So this port owns:
//  - a lock: one turn at a time, FIFO;
//  - a generation counter: events of a turn that was abandoned are dropped;
//  - an abandon timer: a turn silent for PARTNER_ABANDON_MS is let go (S-30 "peer silent"),
//    paused while the visitor has a prompt open, because the runtime's clock pauses then too;
//  - a slow notice: no first output after TURN_SLOW_MS (S-20 "still thinking").
// ponytail: the runtime has no cancel seam (scratchpad/upstream-turn-cancel.md). An abandoned
// turn keeps running there until its own 90 s deadline; the lock is released at abandon and its
// late events are dropped. History is pushed in one synchronous step at the end of a turn
// (engine.js:615-620), so a late finish cannot interleave inside another turn's entries.
import { NO_SPANS, type Spans } from '../obs/spans';
import { PARTNER_ABANDON_MS, TURN_SLOW_MS } from '../config/thresholds';
import type { AskGauge } from './ask-guards';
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
}

export interface TurnPortDeps {
  readonly engine: RuntimeEngine;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
  /** Called when a turn is abandoned (S3-15): close any dialog the stale turn left open. */
  readonly onAbandon?: () => void;
}

export function createTurnPort({ engine, gauge, spans = NO_SPANS, onAbandon }: TurnPortDeps): TurnPort {
  let tail: Promise<void> = Promise.resolve();
  let generation = 0;
  let current: { readonly gen: number; readonly stream: RuntimeTurnStream } | null = null;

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
    const span = spans.start('ss.turn');
    let stream: RuntimeTurnStream;
    try {
      // Proven by tests/e2e/seams.spec.ts (f): streamTurn(text, { slyData, interaction }) returns an AsyncIterable
      // with steer(). VERIFY IN RUNTIME: turn.failed (the other way a stream ends) is untested.
      stream = engine.streamTurn(text, options);
    } catch {
      release();
      span.end({ outcome: 'failed' });
      return { status: 'failed' };
    }
    current = { gen, stream };

    let settle: (o: TurnOutcome) => void = () => undefined;
    const settled = new Promise<TurnOutcome>((resolve) => {
      settle = resolve;
    });
    let abandonTimer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(abandonTimer);
      abandonTimer = setTimeout(() => {
        if (gauge?.busy()) return arm(); // the visitor is deciding, not the peer stalling
        generation += 1; // from now on this turn is not current
        for (const stop of [() => stream.cancel?.(), () => onAbandon?.()]) {
          try {
            stop(); // cancel only if this runtime can (the pin cannot); then close the stale dialog
          } catch {
            /* neither may stop the abandon */
          }
        }
        settle({ status: 'abandoned' });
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
    span.end({ outcome: outcome.status });
    return outcome;
  }

  return {
    run,
    steer: (text) => (current && current.gen === generation ? current.stream.steer(text) : false),
    generation: () => generation,
    isCurrent: () => current !== null && current.gen === generation,
  };
}
