// The `.ssreplay` file (debug/replay.ts; T-696): the log of a real session saved, read back and replayed gives the state the session ended in
// (PR-02); a file that is not one, is from another flow, or has an event the reducer refuses is said so, and the replay stops at that event. A replay
// only reads: it holds no queue, port or store, so it cannot run an action (R2, R3).
import { describe, expect, it } from 'vitest';
import { FLOW_EVENTS_MAX, REPLAY_FILE_MAX_BYTES } from '../../src/config/thresholds';
import { ACCEPTED, exportReplay, parseReplay, REPLAY_EXTENSION, REPLAY_FILE_NAME, REPLAY_VERSION, replayFileFits, runReplay } from '../../src/debug/replay';
import { newStore, toGuestDetails, toReview } from '../flow/driver';
import { hotelGraph } from '../flow/hotel';

const graph = hotelGraph();
const file = (over: Record<string, unknown>): string => JSON.stringify({ ssreplay: REPLAY_VERSION, flow: graph.flow, events: [], ...over });

describe('replay of a real session', () => {
  it('save, read back and replay: every event is taken and the end state is the session\'s own (step, phase, answers, count)', () => {
    const store = newStore();
    toReview(store);
    const parsed = parseReplay(exportReplay(store.graph, store.events()), graph);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const done = runReplay(graph, parsed.events);
    expect(done.stoppedAt).toBeNull();
    expect(done.accepted).toBe(store.events().length);
    expect(done.rows).toHaveLength(store.events().length);
    expect(done.rows.every((r) => r.result === ACCEPTED)).toBe(true);
    expect(done.final).toEqual(store.state());
  });

  it('a row says the step and phase after the event, and the event type', () => {
    const store = newStore();
    toGuestDetails(store);
    const parsed = parseReplay(exportReplay(store.graph, store.events()), graph);
    if (!parsed.ok) throw new Error('not a replay');
    const done = runReplay(graph, parsed.events);
    expect(done.rows[0]).toMatchObject({ index: 0, type: 'StepEntered', step: graph.steps[0]?.id, result: ACCEPTED });
    expect(done.rows.at(-1)).toMatchObject({ step: store.state().step, phase: store.state().phase });
  });

  it('the file holds the flow name and the events and nothing else: no answer is invented, none left out', () => {
    const store = newStore();
    toReview(store);
    const text = exportReplay(store.graph, store.events());
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(['events', 'flow', 'ssreplay']);
    expect(JSON.parse(text)).toEqual({ ssreplay: 1, flow: graph.flow, events: JSON.parse(JSON.stringify(store.events())) });
  });
});

describe('the file name', () => {
  it('is offered with the .ssreplay extension the file input accepts', () => {
    expect(REPLAY_FILE_NAME.endsWith(REPLAY_EXTENSION)).toBe(true);
  });
});

describe('a file that is not a replay for this flow', () => {
  it.each([
    ['not JSON', 'not json {', 'not_json'],
    ['a JSON array', '[]', 'not_replay'],
    ['a JSON string', '"x"', 'not_replay'],
    ['null', 'null', 'not_replay'],
    ['no marker', JSON.stringify({ flow: graph.flow, events: [] }), 'not_replay'],
    ['a marker of another version', file({ ssreplay: 2 }), 'not_replay'],
    ['events that are not a list', file({ events: {} }), 'not_replay'],
    ['another flow', file({ flow: `${graph.flow}-other` }), 'other_flow'],
    ['more events than a session can hold', file({ events: new Array(2 * FLOW_EVENTS_MAX + 1).fill(0) }), 'too_long'],
  ] as const)('%s is refused as %s', (_name, text, reason) => {
    expect(parseReplay(text, graph)).toEqual({ ok: false, reason });
  });

  it('a file over REPLAY_FILE_MAX_BYTES is refused before it is parsed, by its bytes and not its characters; one at the limit is read', () => {
    const pad = (bytes: number): string => file({ events: [], pad: 'x'.repeat(bytes - file({ events: [], pad: '' }).length) });
    expect(parseReplay(pad(REPLAY_FILE_MAX_BYTES), graph).ok).toBe(true);
    expect(parseReplay(pad(REPLAY_FILE_MAX_BYTES + 1), graph)).toEqual({ ok: false, reason: 'too_long' });
    expect(parseReplay(`${file({ events: [] }).slice(0, -1)},"pad":"${'é'.repeat(REPLAY_FILE_MAX_BYTES / 2)}"}`, graph)).toEqual({ ok: false, reason: 'too_long' }); // two bytes a letter
    expect(replayFileFits(REPLAY_FILE_MAX_BYTES)).toBe(true);
    expect(replayFileFits(REPLAY_FILE_MAX_BYTES + 1)).toBe(false);
  });

  it('exactly the longest log restoreFlowStore takes is read (the bound is the same)', () => {
    const parsed = parseReplay(file({ events: new Array(2 * FLOW_EVENTS_MAX).fill(0) }), graph);
    expect(parsed.ok).toBe(true);
  });
});

describe('an event the reducer refuses stops the replay there', () => {
  const log = (): unknown[] => {
    const store = newStore();
    toGuestDetails(store);
    return JSON.parse(JSON.stringify(store.events())) as unknown[];
  };

  it('a damaged event: that row says why, the state is the one before it, nothing after it is run', () => {
    const events = log();
    const bad = 3;
    events[bad] = { id: 'x', t: 0, type: 'Nonsense' };
    const done = runReplay(graph, events);
    expect(done.stoppedAt).toBe(bad);
    expect(done.accepted).toBe(bad);
    expect(done.rows).toHaveLength(bad + 1);
    expect(done.rows[bad]).toMatchObject({ index: bad, type: '-', result: 'malformed' });
    expect(done.final.applied).toBe(bad);
  });

  it('an email in a plain answer is refused (a log with a personal value is not replayed)', () => {
    const events = log();
    const at = events.findIndex((e) => (e as { type?: string }).type === 'FieldAnswered');
    events[at] = { ...(events[at] as object), value: 'someone@example.com' };
    const done = runReplay(graph, events);
    expect(done.stoppedAt).toBe(at);
    expect(done.rows[at]?.result).not.toBe(ACCEPTED);
  });

  it('events in the wrong order are refused by the guards, not replayed into an impossible state', () => {
    const events = log();
    const done = runReplay(graph, [...events].reverse());
    expect(done.stoppedAt).not.toBeNull();
  });

  it('an empty log is the first step, nothing accepted, nothing stopped', () => {
    const done = runReplay(graph, []);
    expect(done).toMatchObject({ accepted: 0, stoppedAt: null, rows: [] });
    expect(done.final.step).toBe(graph.steps[0]?.id);
  });
});
