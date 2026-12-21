// Gate G6: the hotel FlowGraph from the first step to the result with a fake engine, in all three
// modes, with no model call on any tap path (R2), one dialog per write (D-47), and the visitor's
// personal answers only in the vault and in sly_data (R6).
import { describe, expect, it } from 'vitest';
import type { FlowEvent } from '../../src/types';
import { prepareSite } from '../../src/shell/prepare';
import { deriveFor } from '../../src/shell/modes';
import { FakeHost } from '../ports/fake-dialog';
import { FakeSurface, GUEST, fieldsOf, makeSite, realContracts, siteOptions, toGuest, toReview, type TestSite } from './fake-site';

const MODES = ['lean', 'large-simple', 'one-step'] as const;
const TRAIL = ['dates', 'nights', 'guests', 'search', 'policies', 'choose_room', 'room_details', 'hold', 'quote', 'guest_details', 'review', 'commit', 'result'];

const entered = (t: TestSite): string[] =>
  t.site.store.events().flatMap((e: FlowEvent) => (e.type === 'StepEntered' ? [e.stepId] : []));

async function bookIt(t: TestSite): Promise<void> {
  await toReview(t);
  await t.tap('$flow.book_room');
}

describe.each(MODES)('hotel booking in %s mode', (mode) => {
  it('goes from the first step to the result, step by step', async () => {
    const t = await makeSite({ mode });
    await bookIt(t);
    expect(entered(t)).toEqual(TRAIL);
    expect(t.at()).toBe('result');
    expect(t.failures).toEqual([]);
    expect(t.surface.attrs.get('data-ss-mode')).toBe(mode);
  });

  it('shows one screen per step that has a screen, never one for a read or a write', async () => {
    const t = await makeSite({ mode });
    await bookIt(t);
    const steps = t.surface.shown.map((s) => s.plan.step);
    expect(steps).toEqual(['dates', 'nights', 'guests', 'choose_room', 'room_details', 'guest_details', 'review', 'result']);
  });

  it('calls no model on any tap (R2)', async () => {
    const t = await makeSite({ mode });
    await bookIt(t);
    expect(t.engine.streamCalls).toEqual([]);
    expect(t.failures).toEqual([]);
  });

  it('asks once for the hold and once for the booking, and never for a read (D-47, D-34)', async () => {
    const t = await makeSite({ mode });
    await bookIt(t);
    expect(t.engine.actions.ran.map((r) => r.name)).toEqual(['search_rooms', 'get_policies', 'get_room_details', 'hold_room', 'quote_stay', 'book_room']);
    expect(t.host.requests).toHaveLength(2);
  });

  it('keeps the guest in the vault and hands it to book_room as sly_data only (R6)', async () => {
    const t = await makeSite({ mode });
    await bookIt(t);
    const book = t.engine.actions.ran.find((r) => r.name === 'book_room');
    expect(book?.slyData).toEqual(GUEST);
    const everywhere = JSON.stringify([
      book?.args,
      t.site.store.events(),
      t.site.store.state(),
      t.surface.shown.map((s) => ({ plan: s.plan, answers: s.io.answers })),
      t.trace.events,
      t.host.requests,
    ]);
    for (const value of Object.values(GUEST)) expect(everywhere).not.toContain(value);
  });
});

describe('pages of a split step', () => {
  it('one-step mode asks for one field a page: Next saves it and shows the next page', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    expect(t.surface.last.plan.page).toEqual({ index: 0, count: 2 });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestName']);
    await t.tap('$flow.next', { guestName: GUEST.guestName });
    expect(t.surface.last.plan.page).toEqual({ index: 1, count: 2 });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestEmail']);
    expect(t.at()).toBe('guest_details');
    await t.tap('$flow.continue', { guestEmail: GUEST.guestEmail });
    expect(t.at()).toBe('review');
    expect(t.failures).toEqual([]);
  });

  it('lean mode asks for both on one page', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toGuest(t);
    expect(t.surface.last.plan.page).toBeUndefined();
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestName', 'guestEmail']);
  });
});

describe('the hotel as it ships', () => {
  async function chooseRoomFaults(mode: (typeof MODES)[number]): Promise<string> {
    const p = prepareSite(siteOptions(new FakeSurface(), new FakeHost(), { contracts: realContracts }));
    if (!p.ok) throw new Error('prepare failed');
    const step = p.graph.steps.find((s) => s.id === 'choose_room');
    if (!step) throw new Error('no choose_room');
    const r = await p.screens(step, deriveFor(mode), {} as never);
    return r.ok ? '' : r.errors.map((e) => e.detail).join('; ');
  }

  it('shows every room fact on the choose step with cards (large-simple, one-step)', async () => {
    expect(await chooseRoomFaults('large-simple')).toBe('');
    expect(await chooseRoomFaults('one-step')).toBe('');
  });

  // KNOWN GAP (engine-flow form-spec row, layout nodes.ts): the lean list row shows only the name, so
  // pricePerNight and maxGuests fail I6 and lean fails open at this step. `it.fails` goes red when it
  // is fixed: delete leanContracts() in fake-site.ts and this marker then.
  it.fails('shows every room fact on the choose step in lean mode', async () => {
    expect(await chooseRoomFaults('lean')).toBe('');
  });
});
