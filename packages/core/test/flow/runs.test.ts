// D-156: which collect steps sit next to each other (runFrom), which of them lean puts on one screen under a
// heading the site wrote (runOffer), where Back lands (screenStart and previousStep), and that nothing changes
// for large-simple and one-step. Over the hotel's real flow, contracts and copy.
import { describe, expect, it } from 'vitest';
import { previousStep } from '../../src/flow/guards';
import { runOffer, screenStart } from '../../src/flow/run-screen';
import { runFrom } from '../../src/flow/runs';
import { initialState } from '../../src/flow/state';
import type { FlowState } from '../../src/flow/state';
import type { StepSpecContext } from '../../src/flow/step-spec';
import { MODE_PRESET, deriveFor } from '../../src/shell/modes';
import type { CollectStep, CopyKey, FlowGraph } from '../../src/types';
import { copy, hasCopy, spec } from './real-hotel';
import { hotelActions, hotelGraph } from './hotel';

const ctx = (over: Partial<StepSpecContext> = {}): StepSpecContext => ({ graph: hotelGraph(), actions: hotelActions, copy: spec, hasCopy, ...over });
const ids = (steps: readonly { id: string }[]): string[] => steps.map((s) => s.id);
const withCollects = (graph: FlowGraph, extra: CollectStep[]): FlowGraph => ({ ...graph, steps: [...graph.steps, ...extra] });

describe('runFrom', () => {
  it('the hotel: arrival, nights and guests run on from the first; each later step starts a shorter run', () => {
    const g = hotelGraph();
    expect(ids(runFrom(g, 'dates'))).toEqual(['dates', 'nights', 'guests']);
    expect(ids(runFrom(g, 'nights'))).toEqual(['nights', 'guests']);
    expect(ids(runFrom(g, 'guests'))).toEqual(['guests']);
  });

  it('a choice, a read, an info step, a review and an unknown id start no run', () => {
    const g = hotelGraph();
    for (const id of ['choose_room', 'search', 'room_details', 'review', 'result', 'nope']) expect(runFrom(g, id)).toEqual([]);
  });

  it('the personal details are a run of their own: a read stands between them and the stay', () => {
    expect(ids(runFrom(hotelGraph(), 'guest_details'))).toEqual(['guest_details']);
  });

  it('a step of mixed fields, or fields that feed a different place, ends the run', () => {
    const g = hotelGraph();
    const guests = g.steps.find((s) => s.id === 'guests') as CollectStep;
    const other: CollectStep = { id: 'other', kind: 'collect', title_key: 'step.guests.title' as CopyKey, fields: [{ name: 'x', action: 'get_policies', arg: 'x' }], next: guests.next };
    const mixed: CollectStep = { id: 'mixed', kind: 'collect', fields: [{ name: 'y', action: 'search_rooms', arg: 'y' }, { name: 'z', vault: true }], next: guests.next };
    const through = (next: CollectStep) => withCollects({ ...g, steps: g.steps.map((s) => (s.id === 'guests' ? { ...guests, next: next.id } : s)) }, [next]);
    expect(ids(runFrom(through(other), 'dates'))).toEqual(['dates', 'nights', 'guests']);
    expect(ids(runFrom(through(mixed), 'dates'))).toEqual(['dates', 'nights', 'guests']);
    expect(ids(runFrom(through(mixed), 'mixed'))).toEqual(['mixed']); // alone: a run of one is no merge
  });

  it('a loop of collect steps ends where it began', () => {
    const g = hotelGraph();
    const looped: FlowGraph = { ...g, steps: g.steps.map((s) => (s.id === 'guests' ? ({ ...(s as CollectStep), next: 'dates' } as CollectStep) : s)) };
    expect(ids(runFrom(looped, 'dates'))).toEqual(['dates', 'nights', 'guests']);
  });
});

describe('runOffer: lean, and only under a heading the site wrote', () => {
  const lean = deriveFor('lean');
  it('lean with the hotel\'s `.run` key: the heading, the steps, and how many fit', () => {
    const o = runOffer('dates', ctx(), lean);
    expect(o?.title).toBe('step.dates.title.run');
    expect(o?.ids).toEqual(['dates', 'nights', 'guests']);
    expect(o?.count).toBe(3);
  });

  it('one-step gets none; large-simple is offered the run, up to its limit of three', () => {
    expect(runOffer('dates', ctx(), deriveFor('one-step'))).toBeUndefined();
    expect(runOffer('dates', ctx(), deriveFor('large-simple'))?.ids).toEqual(['dates', 'nights', 'guests']);
  });

  it('no `.run` key in the copy: no merge, the engine never makes up a heading', () => {
    expect(runOffer('dates', ctx({ hasCopy: (k) => k !== ('step.dates.title.run' as CopyKey) && hasCopy(k) }), lean)).toBeUndefined();
    expect(runOffer('dates', ctx({ hasCopy: undefined as never }), lean)).toBeUndefined();
  });

  it('a step that is last of its run, or not a collect step, offers nothing', () => {
    for (const id of ['guests', 'choose_room', 'guest_details', 'review']) expect(runOffer(id, ctx(), lean)).toBeUndefined();
  });

  it('the key exists in the real hotel copy table the shell loads', () => {
    expect(copy.entries.has('step.dates.title.run' as CopyKey)).toBe(true);
  });
});

describe('Back leaves a merged screen whole', () => {
  const lean = deriveFor('lean');
  const stateAfterStay = (): FlowState => {
    const g = hotelGraph();
    return { ...initialState(g), step: 'choose_room', trail: ['dates', 'nights', 'guests', 'search', 'policies'], answers: { checkIn: '2027-02-01', nights: 2, guests: 2 } };
  };

  it('screenStart: lean maps every step of the run to its first; one-step maps a step to itself', () => {
    for (const id of ['dates', 'nights', 'guests']) expect(screenStart(id, ctx(), lean)).toBe('dates');
    for (const id of ['dates', 'nights', 'guests']) expect(screenStart(id, ctx(), deriveFor('one-step'))).toBe(id);
    for (const id of ['choose_room', 'guest_details', 'review']) expect(screenStart(id, ctx(), lean)).toBe(id);
  });

  it('screenStart follows what the screen really holds: large-simple that kept two steps on a page starts the next screen at the third', () => {
    const few = deriveFor('large-simple');
    const held = (first: string): number => (first === 'dates' ? 2 : 1);
    expect(screenStart('nights', ctx(), few, held)).toBe('dates');
    expect(screenStart('guests', ctx(), few, held)).toBe('guests');
    expect(screenStart('guests', ctx(), few, () => 3)).toBe('dates');
  });

  it('screenStart without the heading is the step itself', () => {
    const none = ctx({ hasCopy: (k) => k !== ('step.dates.title.run' as CopyKey) && hasCopy(k) });
    expect(screenStart('guests', none, lean)).toBe('guests');
  });

  it('previousStep: lean lands on the first step of the merged screen; with no mapping it is the last step left behind', () => {
    const g = hotelGraph();
    expect(previousStep(g, stateAfterStay(), (id) => screenStart(id, ctx(), lean))).toBe('dates');
    expect(previousStep(g, stateAfterStay())).toBe('guests');
    expect(previousStep(g, stateAfterStay(), (id) => screenStart(id, ctx(), deriveFor('one-step')))).toBe('guests');
  });

  it('a mapping to a step that may not be entered is ignored', () => {
    expect(previousStep(hotelGraph(), stateAfterStay(), (id) => (id === 'guests' ? 'review' : id))).toBe('guests');
  });

  it('the preset of each mode is the one the shell uses (guard on the test\'s own premise)', () => {
    expect(MODE_PRESET.lean).toBe('keyboard-fast');
  });
});
