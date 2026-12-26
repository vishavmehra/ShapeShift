// Design-doc §28, one-step: the hold is asked alone, on a screen of its own after the room's details ("Hold this room?").
// Lean holds from the list and large-simple from the details screen, so neither has a hold screen. Real hotel flow, fake
// engine; the dialog is still the runtime's, asked once (D-47), and no model is called (R2).
import { describe, expect, it } from 'vitest';
import { hasOwnScreen, buildStepSpec } from '../../src/flow/step-spec';
import { writesOwnScreen } from '../../src/flow/write-screen';
import { PRESET_IDS } from '../../src/types';
import { derivedFor } from '../layout/fixtures';
import { buttonsOf, enterStay, fieldsOf, makeSite, type TestSite } from './fake-site';
import { basis, hasCopy, spec } from '../flow/real-hotel';
import type { StepSpecContext } from '../../src/flow/step-spec';

const ran = (t: TestSite): string[] => t.engine.actions.ran.map((r) => r.name);
const heading = (t: TestSite): unknown => t.surface.last.plan.nodes.find((n) => n.c === 'ss-heading' && n.level === 1)?.text;
const atDetails = async (mode: 'lean' | 'large-simple' | 'one-step'): Promise<TestSite> => {
  const t = await makeSite({ mode });
  await enterStay(t);
  if (mode !== 'lean') await t.tap('$flow.choose', { room: 'garden' });
  return t;
};

describe('one-step asks the hold alone', () => {
  it('the details screen says Continue, not Hold this room', async () => {
    const t = await atDetails('one-step');
    expect(t.surface.last.plan.step).toBe('room_details');
    expect(buttonsOf(t.surface.last.plan)).toEqual(['$flow.continue', '$flow.back']);
    expect(ran(t)).not.toContain('hold_room');
  });

  it('Continue shows the hold screen: its own heading, no field, the hold button and Back; nothing is held yet', async () => {
    const t = await atDetails('one-step');
    await t.tap('$flow.continue');
    const page = t.surface.last.plan;
    expect(t.at()).toBe('hold');
    expect(page.step).toBe('hold');
    expect(heading(t)).toBe('flow.hold.title');
    expect(fieldsOf(page)).toEqual([]);
    expect(buttonsOf(page)).toEqual(['$flow.hold_room', '$flow.back']);
    expect(t.host.requests).toHaveLength(0);
    expect(ran(t)).not.toContain('hold_room');
  });

  it('the hold button asks once through the runtime dialog, then the guest details follow; no model is called', async () => {
    const t = await atDetails('one-step');
    await t.tap('$flow.continue');
    await t.tap('$flow.hold_room');
    expect(t.host.requests).toHaveLength(1);
    expect(ran(t)).toEqual(['search_rooms', 'get_policies', 'get_room_details', 'hold_room', 'quote_stay']);
    expect(t.at()).toBe('guest_details');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestName']);
    expect(t.engine.streamCalls).toEqual([]);
    expect(t.failures).toEqual([]);
  });

  it('a declined dialog leaves the hold screen where it is, still asking', async () => {
    const t = await atDetails('one-step');
    await t.tap('$flow.continue');
    t.host.answer = 'decline';
    await t.tap('$flow.hold_room');
    expect(ran(t)).not.toContain('hold_room');
    expect(t.surface.last.plan.step).toBe('hold');
    expect(buttonsOf(t.surface.last.plan)).toContain('$flow.hold_room');
    t.host.answer = 'accept';
    await t.tap('$flow.hold_room');
    expect(t.at()).toBe('guest_details');
    expect(t.host.requests).toHaveLength(2);
  });

  it('Back from the hold screen goes to the details, never to a screen with the hold already pressed', async () => {
    const t = await atDetails('one-step');
    await t.tap('$flow.continue');
    await t.tap('$flow.back');
    expect(t.at()).toBe('room_details');
    expect(buttonsOf(t.surface.last.plan)).toEqual(['$flow.continue', '$flow.back']);
    expect(t.host.requests).toHaveLength(0);
  });
});

describe('the other modes have no hold screen', () => {
  it('lean holds from the list of rooms and large-simple from the details: no screen is the hold step', async () => {
    for (const mode of ['lean', 'large-simple'] as const) {
      const t = await atDetails(mode);
      expect(buttonsOf(t.surface.last.plan)).toContain('$flow.hold_room');
      await t.tap('$flow.hold_room', { room: 'garden' });
      expect(t.surface.shown.map((s) => s.plan.step), mode).not.toContain('hold');
      expect(t.host.requests).toHaveLength(1);
    }
  });
});

describe('the hold screen in the spec adapter', () => {
  const ctx: StepSpecContext = { graph: basis.graph, actions: basis.contracts, copy: spec, hasCopy };
  it('only the visitors who take one question at a time have it', () => {
    const own = PRESET_IDS.filter((p) => writesOwnScreen(derivedFor(p, 200)));
    expect(own.length).toBeGreaterThan(0);
    for (const p of PRESET_IDS) expect(writesOwnScreen(derivedFor(p, 200)), p).toBe(derivedFor(p, 200).ability.chunkLimit === 1);
  });

  it('without the switch a write step has no screen; with it the screen is the site-titled step with no field and the write as its button', () => {
    const write = ctx.graph.steps.find((s) => s.id === 'hold');
    if (write === undefined) throw new Error('no hold step');
    expect(hasOwnScreen(write, ctx)).toBe(false);
    expect(buildStepSpec('hold', ctx).ok).toBe(false);
    const on = { ...ctx, writeScreens: true };
    expect(hasOwnScreen(write, on)).toBe(true);
    const built = buildStepSpec('hold', on);
    if (!built.ok || built.spec.kind === 'review' || built.spec.kind === 'info') throw new Error('no spec');
    expect(built.spec.fields).toEqual([]);
    expect(built.spec.submit.action).toBe('$flow.hold_room');
    expect(built.spec.secondary?.map((b) => b.action)).toEqual(['$flow.back']);
  });

  it('a write with no title never gets a screen, switch or not', () => {
    const graph = { ...ctx.graph, steps: ctx.graph.steps.map((s) => (s.id === 'hold' ? { ...s, title_key: undefined } : s)) } as typeof ctx.graph;
    const write = graph.steps.find((s) => s.id === 'hold');
    if (write === undefined) throw new Error('no hold step');
    expect(hasOwnScreen(write, { ...ctx, graph, writeScreens: true })).toBe(false);
  });

  it('the step before the hold says Continue only when the hold has its own screen', () => {
    const label = (c: typeof ctx) => {
      const r = buildStepSpec('room_details', c);
      return r.ok && r.spec.kind === 'info' ? r.spec.submit?.action : undefined;
    };
    expect(label(ctx)).toBe('$flow.hold_room');
    expect(label({ ...ctx, writeScreens: true })).toBe('$flow.continue');
  });
});
