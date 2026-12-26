// T-742 (design-doc §18 "Empty"): the visitor takes one of the nearest alternatives of an empty choice. The reducer's rule for
// AlternativeChosen (only from a choose step, only a plain field of an earlier collect step that feeds the read the list
// came from), the store's log and replay, and the route the shell walks (guards.alternativeRoute). Real hotel flow.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { alternativeRoute } from '../../src/flow/guards';
import { apply, replay } from '../../src/flow/reducer';
import { initialState } from '../../src/flow/state';
import type { FlowState } from '../../src/flow/state';
import type { FlowGraph, InputModality, Uuid } from '../../src/types';
import { answer, enter, newStore, run } from './driver';
import { hotelGraph } from './hotel';

const graph = hotelGraph();
const E = { id: 'ev-x' as Uuid, t: 0 };
const alt = (field: string, value: unknown, via: unknown = 'touch') => ({ ...E, type: 'AlternativeChosen', field, value, via });

/** dates, nights, guests answered, the search ran and came back: the visitor is on the room choice. */
function atChoice() {
  const s = newStore();
  answer(s, 'checkIn');
  enter(s, 'nights');
  answer(s, 'nights');
  enter(s, 'guests');
  answer(s, 'guests');
  enter(s, 'search');
  run(s, 'search_rooms');
  run(s, 'get_policies');
  expect(s.state().step).toBe('choose_room');
  return s;
}

describe('AlternativeChosen: back to the question with the new answer, the rest kept', () => {
  it('goes to the step that asks the field, replaces that answer, keeps the others and drops the choice\'s own', () => {
    const s = atChoice();
    answer(s, 'room'); // a room chosen from an earlier list: it belonged to the list being replaced
    const before = s.state();
    const r = s.dispatch({ type: 'AlternativeChosen', field: 'checkIn', value: '2027-03-20', via: 'touch' });
    expect(r.ok).toBe(true);
    const now = s.state();
    expect(now.step).toBe('dates');
    expect(now.phase).toBe('collecting');
    expect(now.trail).toEqual([]);
    expect(now.answers).toEqual({ checkIn: '2027-03-20', nights: before.answers['nights'], guests: before.answers['guests'] });
    expect(now.returnTo).toBeNull();
    expect(now.goto).toBeNull();
    expect(now.applied).toBe(before.applied + 1);
  });

  it('is in the log, and the log replays to the live state (PR-02)', () => {
    const s = atChoice();
    s.dispatch({ type: 'AlternativeChosen', field: 'checkIn', value: '2027-03-20', via: 'voice' });
    const last = s.events().at(-1);
    expect(last).toMatchObject({ type: 'AlternativeChosen', field: 'checkIn', value: '2027-03-20', via: 'voice' });
    expect(replay(graph, s.events())).toEqual(s.state());
  });

  it('the walk on is ordinary: the next steps are entered one by one and the read runs again', () => {
    const s = atChoice();
    const route = alternativeRoute(graph, s.state(), 'checkIn', '2027-03-20');
    expect(route).toEqual({ steps: ['nights', 'guests', 'search'], runs: true });
    s.dispatch({ type: 'AlternativeChosen', field: 'checkIn', value: '2027-03-20', via: 'touch' });
    for (const id of route?.steps ?? []) expect(s.dispatch({ type: 'StepEntered', stepId: id }).ok).toBe(true);
    expect(s.state().step).toBe('search');
    expect(run(s, 'search_rooms')).toBe(true); // a read: again, with the new day
    expect(s.state().step).toBe('policies');
    expect(replay(graph, s.events())).toEqual(s.state());
  });
});

describe('AlternativeChosen: what the reducer refuses', () => {
  const state = atChoice().state();
  const reason = (e: unknown, s: FlowState = state) => apply(graph, s, e).rejected;
  const field = (name: string, value: unknown = '2027-03-20') => alt(name, value);

  it('only from a choose step', () => {
    const s = newStore();
    answer(s, 'checkIn');
    expect(apply(graph, s.state(), field('checkIn')).rejected).toBe('not_allowed');
    expect(apply(graph, initialState(graph), field('checkIn')).rejected).toBe('not_allowed');
  });

  it('only a field that exists, is plain and is asked by an earlier collect step', () => {
    expect(reason(field('nope'))).toBe('unknown_field');
    expect(reason(field('guestName'))).toBe('vault_required'); // a personal field is never answered by an alternative
    expect(reason(field('room'))).toBe('not_allowed'); // the choice's own field
    expect(reason(field('checkIn'), { ...state, trail: [] })).toBe('not_allowed'); // that step was not walked
  });

  it('not while busy, not while an outcome is unknown, not out of phase, never a personal-looking value', () => {
    expect(reason(field('checkIn'), { ...state, inflight: { eventId: 'x', action: 'search_rooms', idemKey: 'k', step: 'choose_room' } })).toBe('busy');
    expect(reason(field('checkIn'), { ...state, unresolved: 'book_room' })).toBe('unresolved');
    expect(reason(field('checkIn'), { ...state, phase: 'failed' })).toBe('not_allowed');
    expect(reason(field('checkIn', 'asha@example.com'))).toBe('pii_like');
  });

  it('is malformed with a vault pointer, a bad modality or a value that is not one plain value', () => {
    expect(reason(field('checkIn', { $vault: 'checkIn' }))).toBe('malformed');
    expect(reason(alt('checkIn', '2027-03-20', 'telepathy'))).toBe('malformed');
    expect(reason(field('checkIn', Number.NaN))).toBe('malformed');
    expect(reason(alt('checkIn', undefined))).toBe('malformed'); // (field() would fill in its default)
    for (const notOne of [null, ['2027-03-20'], { day: '2027-03-20' }]) expect(reason(field('checkIn', notOne)), JSON.stringify(notOne)).toBe('malformed'); // one plain value, never a list or an object
  });

  it('a field that does not feed the read the list came from is refused (an alternative is another way to ask the same question)', () => {
    const g = {
      version: 1,
      flow: 'tiny',
      title_key: 'flow.tiny.title',
      steps: [
        { id: 'ask', kind: 'collect', title_key: 'ask.title', fields: [{ name: 'day', action: 'find', arg: 'day' }], next: 'other' },
        { id: 'other', kind: 'collect', title_key: 'other.title', fields: [{ name: 'note', action: 'elsewhere', arg: 'note' }], next: 'find' },
        { id: 'find', kind: 'read', action: 'find', next: 'pick' },
        { id: 'pick', kind: 'choose', title_key: 'pick.title', options_from: 'find.items', field: 'item', next: 'done' },
        { id: 'done', kind: 'result', title_key: 'done.title' },
      ],
    } as unknown as FlowGraph; // keys are plain strings here: the copy-key brand is a type, not a value
    let s = initialState(g);
    for (const e of [
      { type: 'FieldAnswered', field: 'day', value: 'mon', via: 'touch' },
      { type: 'StepEntered', stepId: 'other', at: 0 },
      { type: 'FieldAnswered', field: 'note', value: 'x', via: 'touch' },
      { type: 'StepEntered', stepId: 'find', at: 0 },
      { type: 'ActionRequested', action: 'find', idemKey: 'k' },
    ]) s = apply(g, s, { ...E, ...e }).state;
    // the request above carries the id `ev-x`, so this receipt finishes it; the store would enter `goto` by itself, here it is done by hand
    s = apply(g, s, { ...E, type: 'ReceiptReceived', flowEventId: 'ev-x', receipts: [{ action: 'find', status: 'succeeded', receiptId: 'r1' }] }).state;
    s = apply(g, s, { ...E, type: 'StepEntered', stepId: s.goto, at: 0 }).state;
    expect(s.step).toBe('pick');
    expect(apply(g, s, field('note')).rejected).toBe('not_allowed');
    const ok = apply(g, s, field('day', 'tue'));
    expect(ok.rejected).toBeUndefined();
    expect(ok.state.step).toBe('ask');
    expect(ok.state.answers).toEqual({ day: 'tue', note: 'x' });
  });
});

describe('alternativeRoute: where the walk on can go', () => {
  it('is null where the reducer would refuse', () => {
    const s = newStore();
    answer(s, 'checkIn');
    expect(alternativeRoute(graph, s.state(), 'checkIn', '2027-03-20')).toBeNull();
    expect(alternativeRoute(graph, atChoice().state(), 'guestName', 'x')).toBeNull();
  });

  it('stops where a question has no answer, and then does not run: the visitor is left on the question', () => {
    const state = atChoice().state();
    const answers = { ...state.answers };
    delete answers['guests'];
    expect(alternativeRoute(graph, { ...state, answers }, 'checkIn', '2027-03-20')).toEqual({ steps: ['nights', 'guests'], runs: false });
  });
});

describe('property: AlternativeChosen is total and keeps what it must (PR-01, PR-03)', () => {
  const state = atChoice().state();
  const fields = fc.oneof(fc.constantFrom('checkIn', 'nights', 'guests', 'room', 'guestName', 'guestEmail', 'nope'), fc.string({ maxLength: 12 }));
  const values = fc.oneof(fc.string({ maxLength: 20 }), fc.integer(), fc.boolean(), fc.constant(null), fc.jsonValue({ maxDepth: 2 }));
  const via = fc.constantFrom<InputModality>('touch', 'keyboard', 'voice', 'head', 'switch');

  it('never throws; a refusal returns the same state; an acceptance lands on the field\'s own step with every other answer kept', () => {
    fc.assert(
      fc.property(fields, values, via, (f, v, m) => {
        const r = apply(graph, state, alt(f, v, m));
        if (r.rejected !== undefined) return r.state === state;
        const owner = f === 'checkIn' ? 'dates' : f === 'nights' ? 'nights' : 'guests';
        const kept = Object.entries(state.answers).every(([k, a]) => k === f || k === 'room' || r.state.answers[k] === a);
        return ['checkIn', 'nights', 'guests'].includes(f) && r.state.step === owner && r.state.answers['room'] === undefined && kept && r.state.applied === state.applied + 1;
      }),
      { numRuns: 300 },
    );
  });

  it('a log with the event always replays to the state the store reached', () => {
    fc.assert(
      fc.property(fc.constantFrom('checkIn', 'nights', 'guests'), fc.oneof(fc.string({ maxLength: 10 }), fc.integer({ min: 1, max: 9 })), (f, v) => {
        const s = atChoice();
        s.dispatch({ type: 'AlternativeChosen', field: f, value: v, via: 'touch' });
        return JSON.stringify(replay(graph, s.events())) === JSON.stringify(s.state());
      }),
      { numRuns: 100 },
    );
  });
});
