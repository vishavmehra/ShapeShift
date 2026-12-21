/**
 * PR-09 (I3): a control bound to a non-read action routes through the runtime confirmation.
 * Widened from irreversible-only by D-34: write and irreversible are both covered, each with a
 * positive and a negative property. Never weaken.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkCommitment, D34_ROUTE, ownedActions } from '../../src/compile/invariants/commitment';
import type { CommitmentContext, ConfirmRoute } from '../../src/compile/invariants/commitment';
import type { Effect, FlowStep } from '../../src/types';
import { actionMap, contract, node, planOf } from './fixtures';

const actions = actionMap(
  contract('search_rooms', 'read'),
  contract('hold_room', 'write'),
  contract('release_hold', 'write'),
  contract('extend_hold', 'write'),
  contract('book_room', 'irreversible'),
);

// A flow shaped like api-contracts §3: choose -> hold (write) -> review (for book_room) -> commit.
const steps: Record<string, FlowStep> = {
  choose_room: { id: 'choose_room', kind: 'choose', options_from: 'search_rooms.rooms', field: 'room', next: 'hold' },
  hold: { id: 'hold', kind: 'write', action: 'hold_room', undo: 'release_hold', next: 'review' },
  review: { id: 'review', kind: 'review', for: 'book_room', next: 'commit' },
  commit: { id: 'commit', kind: 'irreversible', action: 'book_room', reconcile_with: 'find_booking', next: 'result' },
  result: { id: 'result', kind: 'result' },
};
const nextOf = (s: FlowStep | undefined): FlowStep | undefined =>
  s !== undefined && 'next' in s ? steps[s.next] : undefined;

function ctxFor(stepId: string, routeOf: (e: Effect) => ConfirmRoute = D34_ROUTE): CommitmentContext {
  const step = steps[stepId];
  return { actions, step, next: nextOf(step), routeOf };
}
const buttonTo = (action: string) =>
  node({ c: 'ss-button', label: `action.${action}.label`, bind: { action: `$flow.${action}` } });
const planAt = (stepId: string, ...actionNames: string[]) =>
  planOf(actionNames.map(buttonTo), { step: stepId });

// Where each non-read action may legitimately be triggered (flow.md S-11, S-12).
const HOME: readonly (readonly [Effect, string, string])[] = [
  ['write', 'hold_room', 'hold'],
  ['write', 'hold_room', 'choose_room'], // the screen that leads into the write step
  ['write', 'release_hold', 'hold'], // undo
  ['irreversible', 'book_room', 'review'], // the Book button sits on the review
  ['irreversible', 'book_room', 'commit'],
];
const NOT_HOME: readonly (readonly [Effect, string, string])[] = [
  ['write', 'hold_room', 'review'],
  ['write', 'hold_room', 'result'],
  ['write', 'release_hold', 'choose_room'],
  ['write', 'extend_hold', 'hold'], // not the step's action or undo
  ['irreversible', 'book_room', 'choose_room'],
  ['irreversible', 'book_room', 'hold'],
  ['irreversible', 'book_room', 'result'],
];

describe.each(['write', 'irreversible'] as const)('I3 for %s actions', (effect) => {
  const home = HOME.filter(([e]) => e === effect);
  const away = NOT_HOME.filter(([e]) => e === effect);

  it('positive: passes on the screen that owns the action', () => {
    for (const [, action, stepId] of home) {
      expect(checkCommitment(planAt(stepId, action), ctxFor(stepId)).ok, `${action}@${stepId}`).toBe(true);
    }
  });

  it('negative: fails on any screen that does not own it', () => {
    for (const [, action, stepId] of away) {
      const r = checkCommitment(planAt(stepId, action), ctxFor(stepId));
      expect(r.ok, `${action}@${stepId}`).toBe(false);
      expect(r.errors[0]?.detail).toContain('I3:');
    }
  });

  it('negative: fails when the port gives this effect a direct execute path', () => {
    const direct = (e: Effect): ConfirmRoute => (e === effect ? 'direct' : D34_ROUTE(e));
    for (const [, action, stepId] of home) {
      const r = checkCommitment(planAt(stepId, action), ctxFor(stepId, direct));
      expect(r.ok, `${action}@${stepId}`).toBe(false);
      expect(r.errors.some((e) => e.detail.includes('direct execute path'))).toBe(true);
    }
  });

  it('negative: fails when the plan names no step, or a different step than the context', () => {
    const [, action, stepId] = home[0] ?? ['', '', ''];
    const noStep: CommitmentContext = { actions, step: undefined, routeOf: D34_ROUTE };
    expect(checkCommitment(planAt(stepId, action), noStep).ok).toBe(false);
    expect(checkCommitment(planAt('other_step', action), ctxFor(stepId)).ok).toBe(false);
  });
});

describe('I3 review Change controls', () => {
  const change = (action: string) =>
    planOf([node({ c: 'ss-review', text: 'review.title', groups: [{ id: 'g', lines: [{ term: 'a', value: 'b' }], change: { label: 'c', action: `$flow.${action}` } }] })], { step: 'review' });

  it('a Change that fires a non-read action must also be owned and confirmed', () => {
    expect(checkCommitment(change('hold_room'), ctxFor('review')).ok).toBe(false); // write, not owned by review
    expect(checkCommitment(change('book_room'), ctxFor('review')).ok).toBe(true); // review is for book_room
    const direct = (e: Effect): ConfirmRoute => (e === 'irreversible' ? 'direct' : D34_ROUTE(e));
    expect(checkCommitment(change('book_room'), ctxFor('review', direct)).ok).toBe(false);
  });

  it('a Change back to an earlier step (an intent) needs no confirmation', () => {
    expect(checkCommitment(change('back'), ctxFor('review')).ok).toBe(true);
  });
});

describe('I3 properties over random plans', () => {
  const ALL = ['search_rooms', 'hold_room', 'release_hold', 'extend_hold', 'book_room', 'choose', 'next'];
  const stepIds = Object.keys(steps);

  it('agrees with an independent oracle: ok iff every non-read control is owned and confirmed', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...stepIds),
        fc.array(fc.constantFrom(...ALL), { minLength: 1, maxLength: 6 }),
        fc.constantFrom<'d34' | 'readOnlyConfirm'>('d34', 'readOnlyConfirm'),
        (stepId, bound, routing) => {
          // 'readOnlyConfirm' is a miswired port: confirms reads, lets writes and irreversibles run.
          const routeOf = routing === 'd34' ? D34_ROUTE : (e: Effect): ConfirmRoute => (e === 'read' ? 'confirm' : 'direct');
          const got = checkCommitment(planAt(stepId, ...bound), ctxFor(stepId, routeOf)).ok;
          const home = new Set(
            HOME.filter(([, , s]) => s === stepId).map(([, a]) => a),
          );
          const expected = bound.every((a) => {
            const e = actions.get(a)?.effect;
            return e === undefined || e === 'read' || (routing === 'd34' && home.has(a));
          });
          return got === expected;
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('reads may be bound anywhere, with or without confirmation', () => {
    fc.assert(
      fc.property(fc.constantFrom(...stepIds), (stepId) =>
        checkCommitment(planAt(stepId, 'search_rooms', 'choose'), ctxFor(stepId, () => 'direct')).ok,
      ),
    );
  });

  it('an explicitly granted extra write (extend_hold) is allowed on the step that grants it', () => {
    const ctx: CommitmentContext = { ...ctxFor('hold'), alsoOwned: new Set(['extend_hold']) };
    expect(checkCommitment(planAt('hold', 'extend_hold'), ctx).ok).toBe(true);
    expect(checkCommitment(planAt('hold', 'extend_hold'), ctxFor('hold')).ok).toBe(false);
  });

  it('ownedActions lists own action, undo, review target and lead-in action', () => {
    expect([...ownedActions(steps['hold'])].sort()).toEqual(['hold_room', 'release_hold']);
    expect([...ownedActions(steps['review'])]).toEqual(['book_room']);
    expect([...ownedActions(steps['choose_room'], steps['hold'])]).toEqual(['hold_room']);
  });
});
