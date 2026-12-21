// The adapter for review, info and result steps (G2 on G1): ReviewSpec and InfoSpec from a FlowStep,
// the action schemas and the site spec, and the compiler's verdict (checkPlan, I1-I8) on what the
// solver makes of them. Review term keys here are test keys: the hotel copy has none yet.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import type { PlanContext } from '../../src/compile/check-plan';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import { changeOwner } from '../../src/flow/screen-spec';
import { FLOW_INTENTS, buildStepSpec } from '../../src/flow/step-spec';
import type { InfoCopy, SpecCopy, StepSpecContext, StepSpecResult } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import type { CopyEntry, CopyKey, PresetId, ScreenPlan, StepId } from '../../src/types';
import { ACTIONS as QUOTE_ACTIONS, LIVE_CATALOG, REVIEW_CONTEXT, liveValidators } from '../layout/screen-fixtures';
import { derivedFor } from '../layout/fixtures';
import { engineCopy, hasCopy as realHasCopy, hotelCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

const key = (s: string): CopyKey => s as CopyKey;
const EXTRA: Record<string, CopyEntry> = {
  'test.term.room': { text: 'Room' }, 'test.term.checkIn': { text: 'Arrive' }, 'test.term.nights': { text: 'Nights' },
  'test.term.guests': { text: 'Guests' }, 'test.term.roomCost': { text: 'Room' }, 'test.term.cleaningFee': { text: 'Cleaning fee' },
  'test.term.total': { text: 'Total' }, 'test.term.cancellation': { text: 'Cancellation' },
  'test.change.stay': { text: 'Change stay details', boundTo: 'change' }, 'test.change.price': { text: 'Change price', boundTo: 'change' },
  'test.floor': { text: 'Floor ⟦N1⟧', params: ['floor'] }, 'test.fee': { text: 'Cleaning fee ⟦N1⟧', params: ['cleaningFee'] },
  'test.total': { text: 'Total ⟦N1⟧', params: ['total'] }, 'test.cancel': { text: 'Cancel', boundTo: 'cancel' },
  // The hotel's action.book_room.label is "Book ⟦P1⟧": a ButtonSpec has no params to fill the token (I4), so the commit label must be token-free.
  'test.book': { text: 'Book this room', boundTo: 'book_room' },
};
const hasCopy = (k: CopyKey): boolean => realHasCopy(k) || k in EXTRA;
const q = (leaf: string) => `$data.get_quote.${leaf}` as never;
const line = (term: string, leaf: string, kind?: 'price' | 'total') => ({ term: key(`test.term.${term}`), value: q(leaf), ...(kind ? { kind } : {}) });

const COPY: SpecCopy = {
  submit: { review: key('test.book'), room_details: key('action.hold.label') }, // room_details leads into the hold write: its button is that action (D-125)
  cancel: { review: key('test.cancel') },
  review: {
    review: [
      { id: 'stay', step: 'dates', change: key('test.change.stay'), lines: [line('room', 'room'), line('checkIn', 'checkIn'), line('nights', 'nights'), line('guests', 'guests')] },
      { id: 'price', step: 'choose_room', change: key('test.change.price'), lines: [line('roomCost', 'roomCost', 'price'), line('cleaningFee', 'cleaningFee', 'price'), line('total', 'total', 'total')] },
      { id: 'policy', lines: [line('cancellation', 'cancellationTerm')] },
    ],
  },
  titleParams: { room_details: { P1: '$data.get_room_details.name' } },
  info: {
    room_details: {
      blocks: [
        { text: '$data.get_room_details.breakfast' as never },
        { text: key('test.floor'), params: { N1: '$data.get_room_details.floor' as never } },
        { text: '$data.get_room_details.stepFree' as never },
        { text: '$data.get_room_details.shower' as never },
        { text: '$data.get_room_details.cancellationTerm' as never },
        { text: key('test.fee'), params: { N1: '$data.get_room_details.cleaningFee' as never } },
      ],
      details: { text: key('step.details.moreCount'), fields: ['get_room_details.accessibility'] },
    },
    result: {
      blocks: [
        { text: key('result.ref'), params: { P1: '$data.book_room.bookingId' as never } },
        { text: key('test.total'), params: { N1: '$data.book_room.total' as never } },
        { text: '$data.book_room.status' as never },
      ],
    },
  },
};
const ROOM: InfoCopy = COPY.info?.['room_details'] ?? { blocks: [] };
const RESULT: InfoCopy = COPY.info?.['result'] ?? { blocks: [] };
const ctx = (over: Partial<StepSpecContext> = {}): StepSpecContext => ({ graph: hotelGraph(), actions: hotelActions, copy: COPY, hasCopy, ...over });
const built = (id: StepId, c = ctx()): Extract<StepSpecResult, { ok: true }>['spec'] => {
  const r = buildStepSpec(id, c);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.spec;
};
const errorsOf = (id: StepId, c: StepSpecContext): string => {
  const r = buildStepSpec(id, c);
  expect(r.ok, id).toBe(false);
  return r.ok ? '' : r.errors.map((e) => e.detail).join('; ');
};
const without = <K extends keyof SpecCopy>(k: K): SpecCopy => { const c = { ...COPY }; delete c[k]; return c; };

describe('review step', () => {
  it('groups with their change controls, the commit button on the action, next to advance, back and cancel after', () => {
    const spec = built('review');
    expect(spec).toMatchObject({
      kind: 'review',
      step: 'review',
      title: 'step.review.title',
      submit: { label: 'test.book', action: '$flow.book_room' },
      advance: { label: 'action.next.label', action: '$flow.next' },
      secondary: [{ label: 'action.back.label', action: '$flow.back' }, { label: 'test.cancel', action: '$flow.cancel' }],
    });
    if (spec.kind !== 'review') throw new Error('kind');
    expect(spec.groups.map((g) => g.id)).toEqual(['stay', 'price', 'policy']);
    expect(spec.groups[0]?.change).toEqual({ label: 'test.change.stay', action: '$flow.change' });
    expect(spec.groups[2]?.change).toBeUndefined();
    expect(spec.groups.flatMap((g) => g.lines.map((l) => l.kind ?? 'text'))).toEqual(['text', 'text', 'text', 'text', 'price', 'price', 'total', 'text']);
  });

  it('a group\'s name (D-95) is its copy key from the site spec, and only the groups that have one carry it', () => {
    const named = { ...COPY, review: { review: (COPY.review?.['review'] ?? []).map((g) => (g.id === 'policy' ? g : { ...g, label: key(`test.group.${g.id}`) })) } };
    const spec = built('review', ctx({ copy: named, hasCopy: (k) => hasCopy(k) || k.startsWith('test.group.') }));
    if (spec.kind !== 'review') throw new Error('kind');
    expect(spec.groups.map((g) => g.label)).toEqual(['test.group.stay', 'test.group.price', undefined]);
    expect('label' in (spec.groups[2] ?? {})).toBe(false);
    expect(errorsOf('review', ctx({ copy: named }))).toMatch(/test\.group\.stay is not in the copy table/);
  });

  it('a group id names the step that owns it, so Change knows where to go', () => {
    expect(changeOwner(COPY, 'review', 'stay')).toBe('dates');
    expect(changeOwner(COPY, 'review', 'price')).toBe('choose_room');
    expect(changeOwner(COPY, 'review', 'policy')).toBeUndefined();
    expect(changeOwner(COPY, 'review', 'nope')).toBeUndefined();
    expect(changeOwner(COPY, 'nope', 'stay')).toBeUndefined();
    const noControl = { review: { review: [{ id: 'x', step: 'dates', lines: [line('room', 'room')] }] } };
    expect(changeOwner(noControl, 'review', 'x')).toBeUndefined(); // no Change control, so nothing to route
  });

  it.each([
    ['no groups in the site spec', without('review'), /review needs groups/],
    ['no submit label', { ...COPY, submit: {} }, /review has no submit label/],
    ['a change with no owning step', { ...COPY, review: { review: [{ id: 'stay', change: key('test.change.stay'), lines: [line('room', 'room')] }] } }, /group stay has a change control but no step/],
    ['two groups with one id', { ...COPY, review: { review: [{ id: 'a', lines: [line('room', 'room')] }, { id: 'a', lines: [line('total', 'total')] }] } }, /group id a is used twice/],
    ['an empty group', { ...COPY, review: { review: [{ id: 'a', lines: [] }] } }, /group a has no lines/],
    ['a term key that is not in the copy table', { ...COPY, review: { review: [{ id: 'a', lines: [{ term: key('test.term.nope'), value: q('room') }] }] } }, /test\.term\.nope is not in the copy table/],
  ])('refuses %s', (_n, copy, why) => {
    expect(errorsOf('review', ctx({ copy }))).toMatch(why);
  });
});

describe('info and result steps', () => {
  it('info: blocks in order, the long text under details, the write it leads into as the primary (D-125), back after', () => {
    const spec = built('room_details');
    expect(spec).toMatchObject({
      kind: 'info',
      step: 'room_details',
      title: 'step.details.title',
      titleParams: { P1: '$data.get_room_details.name' },
      details: { text: 'step.details.moreCount', fields: ['get_room_details.accessibility'] },
      submit: { label: 'action.hold.label', action: '$flow.hold_room' },
      secondary: [{ label: 'action.back.label', action: '$flow.back' }],
    });
    if (spec.kind !== 'info') throw new Error('kind');
    expect(spec.blocks).toHaveLength(6);
  });

  it('result: no submit and no back (booked: no way back), the booking facts as blocks', () => {
    const spec = built('result');
    expect(spec).toMatchObject({ kind: 'info', step: 'result', title: 'result.title' });
    expect('submit' in spec).toBe(false);
    expect('secondary' in spec).toBe(false);
  });

  const details = ROOM.details === undefined ? {} : { details: ROOM.details };
  const withInfo = (id: string, info: InfoCopy): SpecCopy => ({ ...COPY, info: { ...COPY.info, [id]: info } });
  it.each([
    ['no blocks in the site spec', { ...COPY, info: {} }, 'room_details', /room_details needs blocks/],
    ['a field of the original left out', withInfo('room_details', { blocks: ROOM.blocks.filter((b) => !String(b.params?.['N1']).endsWith('floor')), ...details }), 'room_details', /floor is neither shown nor under details/],
    ['the long text left out of details', withInfo('room_details', { blocks: ROOM.blocks }), 'room_details', /accessibility is neither shown nor under details/],
    ['a result that drops the total', withInfo('result', { blocks: RESULT.blocks.slice(0, 1) }), 'result', /total is neither shown nor under details/],
    ['an empty details list', withInfo('room_details', { blocks: ROOM.blocks, details: { text: key('step.details.moreCount'), fields: [] } }), 'room_details', /details needs at least one field/],
  ])('refuses %s', (_n, copy, id, why) => {
    expect(errorsOf(id, ctx({ copy }))).toMatch(why);
  });
});

describe('back and cancel (secondary buttons)', () => {
  it('every screen but the first and the last has Back; Cancel only where the site spec gives its label', () => {
    for (const s of hotelGraph().steps) {
      if (!['collect', 'choose', 'review', 'info', 'result'].includes(s.kind)) continue;
      const spec = buildStepSpec(s.id, ctx({ copy: { ...COPY, labels: { guestName: key('step.name.title'), guestEmail: key('step.email.title') }, choices: { room: { n: 4 } }, titleParams: { ...COPY.titleParams, choose_room: { N1: '$data.search_rooms.count' as never } } } }));
      expect(spec.ok, s.id).toBe(true);
      if (!spec.ok) continue;
      const back = (spec.spec.secondary ?? []).some((b) => b.action === '$flow.back');
      expect(back, s.id).toBe(s.id !== 'dates' && s.kind !== 'result');
      expect((spec.spec.secondary ?? []).some((b) => b.action === '$flow.cancel'), s.id).toBe(s.id === 'review');
    }
  });

  it('every binding is a registered intent or the action the step is for', () => {
    const intents = (spec: ReturnType<typeof built>): string[] => [
      spec.submit?.action ?? '', ...(spec.secondary ?? []).map((b) => b.action),
      ...(spec.kind === 'review' ? [spec.advance.action, ...spec.groups.flatMap((g) => (g.change ? [g.change.action] : []))] : []),
    ].filter(Boolean).map((a) => a.slice('$flow.'.length));
    for (const id of ['review', 'room_details', 'result']) {
      for (const name of intents(built(id))) expect(FLOW_INTENTS.has(name) || hotelActions.some((a) => a.name === name), name).toBe(true);
    }
    expect([...FLOW_INTENTS]).toContain('cancel');
  });
});

describe('vault is a flag on the field, not a side list', () => {
  it('guest_details carries vault: true on both fields and the result has no vault list', () => {
    const r = buildStepSpec('guest_details', ctx({ copy: { labels: { guestName: key('step.name.title'), guestEmail: key('step.email.title') } } }));
    expect(r.ok).toBe(true);
    if (!r.ok || r.spec.kind === 'review' || r.spec.kind === 'info') return;
    expect(r.spec.fields.map((f) => f.vault)).toEqual([true, true]);
    expect('vault' in r).toBe(false);
  });

  it('only vault fields carry it (property over random collect steps)', () => {
    fc.assert(fc.property(fc.constantFrom('dates', 'nights', 'guests'), (id) => {
      const r = buildStepSpec(id, ctx({ copy: { submit: { guests: key('action.search.label') } } }));
      expect(r.ok).toBe(true);
      if (r.ok && r.spec.kind !== 'review' && r.spec.kind !== 'info') for (const f of r.spec.fields) expect('vault' in f).toBe(false);
    }));
  });
});

// ---- the compiler's verdict on what the solver makes of the adapter's output ------------------

const copyMap = (): ReadonlyMap<CopyKey, CopyEntry> => new Map(Object.entries({ ...hotelCopy, ...engineCopy, ...EXTRA }) as [CopyKey, CopyEntry][]);
const actions = new Map([...QUOTE_ACTIONS, ...hotelActions.map((a) => [a.name, a] as const)]);
function verdicts(id: StepId, preset: PresetId, vp: number): string[] {
  const spec = built(id);
  const solved = solve({ step: spec, derived: derivedFor(preset, 200), catalog: LIVE_CATALOG, viewportHeightPx: vp });
  if (!solved.ok) return [`solve: ${solved.reason} ${solved.detail ?? ''}`];
  const step = hotelGraph().steps.find((s) => s.id === id)!;
  const plans: readonly ScreenPlan[] = solved.value.plans;
  return plans.flatMap((p) => {
    const pc: PlanContext = {
      catalog: LIVE_CATALOG.components,
      bindings: { actions, intents: FLOW_INTENTS, targets: new Map() },
      commitment: { step, ...('next' in step ? { next: hotelGraph().steps.find((x) => x.id === step.next) } : {}), routeOf: D34_ROUTE },
      copy: copyMap(),
      pages: plans,
      originalFields: id === 'review' ? ['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellationTerm'] : id === 'room_details' ? ['name', 'floor', 'stepFree', 'shower', 'breakfast', 'cancellationTerm', 'cleaningFee', 'accessibility'] : [],
      ...(id === 'review' ? { review: REVIEW_CONTEXT } : {}),
    };
    const r = checkPlan(p, liveValidators.plan, pc);
    return r.ok ? [] : r.errors.map((e) => e.detail);
  });
}

describe('checkPlan accepts what the adapter and the solver make (I1-I8)', () => {
  it.each(['review', 'room_details', 'result'])('%s, in every mode and on a short screen', (id) => {
    for (const preset of ['screen-reader', 'large-simple', 'one-step'] as const) {
      for (const vp of [844, 480]) expect(verdicts(id, preset, vp), `${id} ${preset} ${vp}`).toEqual([]);
    }
  });
});
