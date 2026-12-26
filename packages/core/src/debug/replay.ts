// The `.ssreplay` file and its replay (technical-doc §4, §8; flow.md F-08; T-696). A session's accepted FlowEvents are the whole truth about where the
// flow was: "Replay(events) = state" (testing.md PR-02). The file is that log and the name of its flow:
//     { "ssreplay": 1, "flow": "<FlowGraph.flow>", "events": [ ...FlowEvent ] }
// The log holds no personal value by contract (technical-doc §4: a personal field is a `{ $vault }` pointer, and the reducer refuses an email or a phone
// number in a plain value), so it is safe to save; a log with such a value is refused when it is replayed ('pii_like').
// A replay only READS: it runs the pure reducer over the events and reports each step. It never runs an action, never touches the live FlowStore, never
// asks a model and never repeats an irreversible call (R2, R3). A log the reducer rejects at some event was damaged or edited: the replay stops there and
// says which event and why, as `restoreFlowStore` does for a tab restore.
import { FLOW_EVENTS_MAX, REPLAY_FILE_MAX_BYTES } from '../config/thresholds';
import { wellFormed } from '../flow/event-shape';
import { apply, type Rejection } from '../flow/reducer';
import { initialState, type FlowState } from '../flow/state';
import type { FlowEvent, FlowGraph } from '../types';

export const REPLAY_VERSION = 1;
export const REPLAY_EXTENSION = '.ssreplay';
export const REPLAY_MIME = 'application/json';
/** The name the saved file is offered under (a plain literal, so a production build can drop it with the panel; the test pins it to the extension). */
export const REPLAY_FILE_NAME = 'session.ssreplay';

/** The text of the file for a session: its flow and its accepted events (`FlowStore.events()`). */
export function exportReplay(graph: FlowGraph, events: readonly FlowEvent[]): string {
  return JSON.stringify({ ssreplay: REPLAY_VERSION, flow: graph.flow, events });
}

/** Is a file of this many bytes small enough to read as a replay? */
export const replayFileFits = (bytes: number): boolean => bytes <= REPLAY_FILE_MAX_BYTES;

export type ReplayRefusal = 'not_json' | 'not_replay' | 'other_flow' | 'too_long';
export type ReplayParse =
  | { readonly ok: true; readonly events: readonly unknown[] }
  | { readonly ok: false; readonly reason: ReplayRefusal };

/**
 * The events of a `.ssreplay` text for this graph. The events stay `unknown`: the reducer judges each one (`apply` is total and never throws).
 * The length bound is the one `restoreFlowStore` uses: finishing events may pass the cap, never double it. A file over REPLAY_FILE_MAX_BYTES is refused
 * before it is parsed (`replayFileFits` says it from a file's size, before it is even read).
 */
export function parseReplay(text: string, graph: FlowGraph): ReplayParse {
  if (!replayFileFits(new TextEncoder().encode(text).byteLength)) return { ok: false, reason: 'too_long' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  if (typeof data !== 'object' || data === null) return { ok: false, reason: 'not_replay' };
  const events: unknown = Reflect.get(data, 'events');
  if (Reflect.get(data, 'ssreplay') !== REPLAY_VERSION || !Array.isArray(events)) return { ok: false, reason: 'not_replay' };
  if (Reflect.get(data, 'flow') !== graph.flow) return { ok: false, reason: 'other_flow' };
  if (events.length > 2 * FLOW_EVENTS_MAX) return { ok: false, reason: 'too_long' };
  return { ok: true, events: events as readonly unknown[] };
}

/** The word of a row the reducer took. A refused row carries the reducer's own `Rejection` code instead. */
export const ACCEPTED = 'accepted';
/** The event type of a row whose event was not even well formed. */
export const NO_TYPE = '-';

export interface ReplayRow {
  readonly index: number;
  readonly type: string;
  /** The step and phase after the event (before it, for a refused one). */
  readonly step: string;
  readonly phase: string;
  readonly result: typeof ACCEPTED | Rejection;
}

export interface ReplayResult {
  readonly rows: readonly ReplayRow[];
  /** The state after the last accepted event. */
  readonly final: FlowState;
  readonly accepted: number;
  /** The index of the first refused event, or null when every event was taken. */
  readonly stoppedAt: number | null;
}

/** Run `events` through the reducer from the graph's first step. Pure; stops at the first event the reducer refuses. */
export function runReplay(graph: FlowGraph, events: readonly unknown[]): ReplayResult {
  let state = initialState(graph);
  const rows: ReplayRow[] = [];
  for (const [index, event] of events.entries()) {
    const type = wellFormed(event) ? event.type : NO_TYPE;
    const out = apply(graph, state, event);
    if (out.rejected !== undefined) {
      rows.push({ index, type, step: state.step, phase: state.phase, result: out.rejected });
      return { rows, final: state, accepted: index, stoppedAt: index };
    }
    state = out.state;
    rows.push({ index, type, step: state.step, phase: state.phase, result: ACCEPTED });
  }
  return { rows, final: state, accepted: events.length, stoppedAt: null };
}
