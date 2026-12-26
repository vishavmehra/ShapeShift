// D-156: the lean room page (choose, hold and ask the guest on one page). Pure: which steps form it, when a site has
// opted in, what it is called, and the two specs it is made of. No page is solved here (shell/stay.test.ts does that).
import { describe, expect, it } from 'vitest';
import { STAY_TITLE_SUFFIX, hasNoScreen, stayOf, stayStart } from '../../src/flow/stay';
import { staySpecs } from '../../src/flow/stay-screen';
import type { StepSpecContext } from '../../src/flow/step-spec';
import { deriveFor } from '../../src/shell/modes';
import type { CopyKey, FlowGraph, FlowStep } from '../../src/types';
import { hotelActions, hotelGraph } from './hotel';
import { hasCopy, spec } from './real-hotel';

const lean = deriveFor('lean');
const TITLE = 'step.room.title.hold' as CopyKey;
const ctx = (over: Partial<StepSpecContext> = {}): StepSpecContext => ({ graph: hotelGraph(), actions: hotelActions, copy: spec, hasCopy, ...over });
const rewire = (id: string, patch: Record<string, unknown>): FlowGraph => {
  const g = hotelGraph();
  return { ...g, steps: g.steps.map((s) => (s.id === id ? ({ ...s, ...patch } as FlowStep) : s)) };
};

describe('stayOf: lean, and only under a heading the site wrote', () => {
  it('the hotel: choose_room, room_details, hold, the quote read, guest_details, under the choose step\'s title plus the suffix', () => {
    const s = stayOf(hotelGraph(), lean, hasCopy);
    expect(s?.choose.id).toBe('choose_room');
    expect(s?.info.id).toBe('room_details');
    expect(s?.write.id).toBe('hold');
    expect(s?.between).toEqual(['quote']);
    expect(s?.collect.id).toBe('guest_details');
    expect(s?.title).toBe(TITLE);
    expect(STAY_TITLE_SUFFIX).toBe('.hold');
  });

  it('no key in the copy (or no way to look): no page, the engine never makes up a heading', () => {
    expect(stayOf(hotelGraph(), lean, (k) => k !== TITLE && hasCopy(k))).toBeUndefined();
    expect(stayOf(hotelGraph(), lean, undefined)).toBeUndefined();
  });

  it('large-simple and one-step never have it: they keep a screen for the details', () => {
    for (const mode of ['large-simple', 'one-step'] as const) expect(stayOf(hotelGraph(), deriveFor(mode), hasCopy)).toBeUndefined();
  });

  it('the chain must be exactly choose, info, write, reads, collect; any other shape gives none', () => {
    expect(stayOf(rewire('room_details', { next: 'quote' }), lean, hasCopy)).toBeUndefined(); // the info does not lead into a write
    expect(stayOf(rewire('hold', { next: 'review' }), lean, hasCopy)).toBeUndefined(); // no collect after the write
    expect(stayOf(rewire('choose_room', { next: 'hold' }), lean, hasCopy)).toBeUndefined(); // no info step between
  });

  it('a read loop between the write and the collect step cannot hang the search', () => {
    const g = rewire('quote', { next: 'quote' });
    expect(stayOf(g, lean, hasCopy)).toBeUndefined();
  });
});

describe('the steps with no screen of their own', () => {
  const s = stayOf(hotelGraph(), lean, hasCopy);
  it('the details and the reads after the hold have none; the list and the guest\'s questions do', () => {
    if (s === undefined) throw new Error('no stay');
    expect(hasNoScreen(s, 'room_details')).toBe(true);
    expect(hasNoScreen(s, 'quote')).toBe(true);
    for (const id of ['dates', 'choose_room', 'hold', 'guest_details', 'review']) expect(hasNoScreen(s, id)).toBe(false);
  });

  it('Back from a step the page passes through lands on the list; a step that has its own screen starts it', () => {
    if (s === undefined) throw new Error('no stay');
    for (const id of ['room_details', 'hold', 'quote']) expect(stayStart(s, id)).toBe('choose_room');
    for (const id of ['dates', 'choose_room', 'guest_details', 'review']) expect(stayStart(s, id)).toBeUndefined();
  });
});

describe('staySpecs: the two specs of the page', () => {
  const s = stayOf(hotelGraph(), lean, hasCopy);
  it('before the hold: the list under the page\'s heading, its button the hold (label and action), Back kept', () => {
    if (s === undefined) throw new Error('no stay');
    const r = staySpecs(s, ctx());
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    expect(r.hold.title).toBe(TITLE);
    expect(r.hold.titleParams).toBeUndefined();
    expect(r.hold.fields.map((f) => f.name)).toEqual(['room']);
    expect(r.hold.submit).toEqual({ label: 'action.hold.label', action: '$flow.hold_room' });
    expect(r.hold.secondary?.map((b) => b.action)).toEqual(['$flow.back']);
  });

  it('after the hold: the guest\'s fields under the same heading, the details to put above them', () => {
    if (s === undefined) throw new Error('no stay');
    const r = staySpecs(s, ctx());
    if (!r.ok) throw new Error('specs');
    expect(r.held.title).toBe(TITLE);
    expect(r.held.fields.map((f) => f.name)).toEqual(['guestName', 'guestEmail']);
    expect(r.held.submit.action).toBe('$flow.continue');
    expect(r.details.kind).toBe('info');
    expect(r.details.blocks.length).toBeGreaterThan(0);
  });

  it('an info step with no hold button fails the build, not the visitor\'s screen', () => {
    if (s === undefined) throw new Error('no stay');
    const noLabel = { ...spec, submit: Object.fromEntries(Object.entries(spec.submit ?? {}).filter(([k]) => k !== 'room_details')) };
    const r = staySpecs(s, ctx({ copy: noLabel }));
    expect(r.ok).toBe(false);
  });
});
