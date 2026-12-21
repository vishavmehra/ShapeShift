// I6 needs "the fields the original step presents". originalFields computes them from the FlowStep
// and the action schemas, so the compiler never trusts the plan to say what it left out.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkParity } from '../../src/compile/invariants/parity';
import { originalFields } from '../../src/flow/original-fields';
import { buildStepSpec } from '../../src/flow/step-spec';
import type { SpecCopy } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import type { ActionContract, CopyEntry, CopyKey } from '../../src/types';
import { FULL_CATALOG, derivedFor } from '../layout/fixtures';
import { engineCopy, hasCopy, hotelCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

const key = (s: string): CopyKey => s as CopyKey;
const REVIEW = { reviewDetails: ['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellation'], aliases: { cancellation: 'cancellationTerm' } };
const ctxOf = (actions: readonly ActionContract[] = hotelActions) => ({ graph: hotelGraph(), actions, review: REVIEW });
const fieldsOf = (id: string, actions = hotelActions): readonly string[] => {
  const r = originalFields(id, ctxOf(actions));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.fields;
};

describe('originalFields: what the original step presents', () => {
  it('collect: every field it asks for, vault fields included', () => {
    expect(fieldsOf('dates')).toEqual(['checkIn']);
    expect(fieldsOf('guest_details')).toEqual(['guestName', 'guestEmail']);
  });

  it('choose: the control and every fact about an option, but not the identifier it stores', () => {
    expect(fieldsOf('choose_room')).toEqual(['room', 'name', 'pricePerNight', 'maxGuests']);
  });

  it('info: every field of the output it shows, nested objects by leaf name, arrays as one field', () => {
    expect(fieldsOf('room_details')).toEqual(['name', 'floor', 'stepFree', 'shower', 'breakfast', 'cancellationTerm', 'cleaningFee', 'accessibility']);
    const nested: ActionContract = { name: 'get_room_details', description: '', effect: 'read', inputSchema: { type: 'object' }, outputSchema: { type: 'object', properties: { id: { type: 'string' }, size: { type: 'object', properties: { m2: { type: 'integer' }, rooms: { type: 'integer' } } }, tags: { type: 'array', items: { type: 'string' } } } } };
    expect(fieldsOf('room_details', [nested])).toEqual(['m2', 'rooms', 'tags']);
  });

  it('result: what the booking action returns; review: the site\'s reviewDetails (aliased); no screen, no fields', () => {
    expect(fieldsOf('result')).toEqual(['bookingId', 'total', 'status']);
    expect(fieldsOf('review')).toEqual(['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellationTerm']);
    for (const id of ['search', 'policies', 'hold', 'commit']) expect(fieldsOf(id)).toEqual([]);
    const noDetails = originalFields('review', { graph: hotelGraph(), actions: hotelActions });
    expect(noDetails.ok).toBe(false);
    if (!noDetails.ok) expect(noDetails.errors[0]).toMatchObject({ code: 'VALIDATION', at: 'flow.original-fields' });
    expect(originalFields('nope', ctxOf()).ok).toBe(false);
  });

  it('an unknown action, or a list that is not there, is an error and never an empty list', () => {
    const none = originalFields('room_details', ctxOf([]));
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors[0]?.detail).toMatch(/unknown action get_room_details/);
    const noRooms = originalFields('choose_room', ctxOf(hotelActions.filter((a) => a.name !== 'search_rooms')));
    expect(noRooms.ok).toBe(false);
    const noList = hotelActions.map((a) => (a.name === 'search_rooms' ? { ...a, outputSchema: { type: 'object', properties: {} } } : a));
    expect(originalFields('choose_room', ctxOf(noList)).ok).toBe(false);
  });

  it('the adapter never drops what parity asks for: every collect and choose field is in the StepSpec', () => {
    for (const id of ['dates', 'nights', 'guests', 'guest_details']) {
      const built = buildStepSpec(id, { graph: hotelGraph(), actions: hotelActions, copy: HOTEL_COPY, hasCopy });
      expect(built.ok, id).toBe(true);
      if (built.ok && built.spec.kind !== 'review' && built.spec.kind !== 'info') expect(built.spec.fields.map((f) => f.name)).toEqual(fieldsOf(id));
    }
    const room = buildStepSpec('choose_room', { graph: hotelGraph(), actions: hotelActions, copy: HOTEL_COPY, hasCopy });
    expect(room.ok && room.spec.kind !== 'review' && room.spec.kind !== 'info' && room.spec.fields.map((f) => f.name)).toEqual(['room']);
  });

  it('is pure: the same input gives the same output and frozen input is fine', () => {
    const frozen = structuredClone(hotelActions) as ActionContract[];
    const deep = (v: unknown): void => { if (typeof v === 'object' && v !== null) { Object.freeze(v); Object.values(v).forEach(deep); } };
    deep(frozen);
    fc.assert(fc.property(fc.constantFrom('dates', 'choose_room', 'room_details', 'guest_details'), (id) => {
      expect(originalFields(id, ctxOf(frozen))).toEqual(originalFields(id, ctxOf()));
    }));
  });
});

// ---- I6 end to end: solver output against the fields computed from the flow -------------------

const HOTEL_COPY: SpecCopy = {
  labels: { guestName: key('step.name.title'), guestEmail: key('step.email.title') },
  submit: { guests: key('step.search.button') },
  titleParams: { choose_room: { N1: '$data.search_rooms.count' } },
  choices: { room: { lines: [key('step.room.card.price')], more: key('step.room.more'), n: 4 } },
};
const copyMap = (extra: Record<string, CopyEntry> = {}): ReadonlyMap<CopyKey, CopyEntry> =>
  new Map(Object.entries({ ...hotelCopy, ...engineCopy, ...extra }) as [CopyKey, CopyEntry][]);

function parity(id: string, spec: SpecCopy, extra: Record<string, CopyEntry> = {}): readonly string[] {
  const ctx = { graph: hotelGraph(), actions: hotelActions, copy: spec, hasCopy: (k: CopyKey) => hasCopy(k) || k in extra };
  const built = buildStepSpec(id, ctx);
  if (!built.ok) throw new Error(built.errors.map((e) => e.detail).join('; '));
  const solved = solve({ step: built.spec, derived: derivedFor('large-simple', 0.2), catalog: FULL_CATALOG, viewportHeightPx: 844 });
  if (!solved.ok) throw new Error(solved.reason);
  const r = checkParity(solved.value.plans, { originalFields: fieldsOf(id), copy: copyMap(extra) });
  return r.ok ? [] : r.errors.map((e) => e.detail);
}

describe('I6 over the solver output for the hotel', () => {
  it('every form step passes parity with the fields the flow computes', () => {
    for (const id of ['dates', 'nights', 'guests', 'guest_details']) expect(parity(id, HOTEL_COPY), id).toEqual([]);
  });

  it('a room card that leaves out how many it sleeps fails I6, and a line for it passes', () => {
    expect(parity('choose_room', HOTEL_COPY).join(';')).toMatch(/maxGuests/);
    const sleeps = key('step.room.card.sleeps');
    const withSleeps: SpecCopy = { ...HOTEL_COPY, choices: { room: { lines: [key('step.room.card.price'), sleeps], more: key('step.room.more'), n: 4 } } };
    expect(parity('choose_room', withSleeps, { [sleeps]: { text: 'Sleeps ⟦N1⟧', params: ['maxGuests'] } as CopyEntry })).toEqual([]);
  });
});
