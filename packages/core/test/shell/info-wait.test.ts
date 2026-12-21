// An info step shows what its read returned on this visit (hotel room_details, `data_from: get_room_details`).
// While the read is on its way the step waits and the status line says so; it never draws a screen with a
// value missing ("no value for roomName"), and never the room of an earlier visit.
import { describe, expect, it, vi } from 'vitest';
import { STAY, ROOMS, macrotask, makeSite, toReview, type TestSite } from './fake-site';

const isDetails = (plan: unknown): boolean => JSON.stringify(plan).includes('step.details.title');
const detailsShown = (t: TestSite) => t.surface.shown.filter((s) => isDetails(s.plan));
const room = (id: unknown) => ROOMS.find((r) => r.id === id) ?? ROOMS[0];

/** A read that, while `held` is true, answers only when `release()` is called. */
function slow(held = true) {
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => (release = resolve));
  const gate = { held, open, release: () => release() };
  return gate;
}
const roomRead = (gate: ReturnType<typeof slow>) => async (a: Record<string, unknown>) => {
  if (gate.held) await gate.open;
  return { id: room(a['room'])?.id, name: room(a['room'])?.name, cancellationTerm: 'free until 2 days before', cleaningFee: 300, accessibility: [] };
};
/** The read is out (the flow is running it), then a few more turns so a wrong early draw would have happened. */
const readIsOut = async (t: TestSite): Promise<void> => {
  await vi.waitFor(() => expect(t.site.store.state().phase).toBe('running'));
  for (let i = 0; i < 3; i += 1) await macrotask();
};

/** Walk to the point just before the details: the visitor taps a room while its read is held. */
async function chooseWhileHeld(gate: ReturnType<typeof slow>) {
  const t = await makeSite({ behaviour: { details: roomRead(gate) } });
  await t.tap('$flow.continue', { checkIn: STAY.checkIn });
  await t.tap('$flow.continue', { nights: STAY.nights });
  await t.tap('$flow.continue', { guests: STAY.guests });
  void t.surface.last.io.onTap({ action: '$flow.choose', values: { room: 'garden' } }); // not awaited: the read is held
  await readIsOut(t);
  return t;
}

describe('the room details wait for their read', () => {
  it('draws nothing for the step while the read is out, and the status line says it is working', async () => {
    const gate = slow();
    const t = await chooseWhileHeld(gate);
    expect(t.at()).toBe('room_details');
    expect(detailsShown(t)).toHaveLength(0);
    expect(t.surface.status_).toBe('Working on it');
    gate.release();
    await t.site.idle();
  });

  it('draws the step once, with the room in the store, when the read returns', async () => {
    const gate = slow();
    const t = await chooseWhileHeld(gate);
    gate.release();
    await t.site.idle();
    const shown = detailsShown(t);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.roomName).toBe('Garden room');
    expect(t.surface.status_).toBeNull();
    expect(t.failures).toEqual([]);
  });

  it('a mode switch while it waits draws nothing early, then the step once in the new mode', async () => {
    const gate = slow();
    const t = await chooseWhileHeld(gate);
    const switched = t.site.setMode('large-simple');
    for (let i = 0; i < 3; i += 1) await macrotask();
    expect(detailsShown(t)).toHaveLength(0);
    gate.release();
    await switched;
    const shown = detailsShown(t);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.roomName).toBe('Garden room');
    expect(t.surface.attrs.get('data-ss-mode')).toBeDefined();
  });

  it('the screen before it is stale from the moment the step is entered: a late press on it is refused', async () => {
    const gate = slow();
    const t = await chooseWhileHeld(gate);
    const late = await t.surface.shown.at(-1)?.io.onTap({ action: '$flow.choose', values: { room: 'lake' } });
    expect(late).toBe(false);
    gate.release();
    await t.site.idle();
    expect(detailsShown(t)[0]?.roomName).toBe('Garden room');
  });

  it('a second visit waits for its own read: it never shows the room of the first', async () => {
    const gate = slow(false); // the first visit is answered at once
    const t = await makeSite({ behaviour: { details: roomRead(gate) } });
    await toReview(t);
    gate.held = true;
    await t.tap('$flow.change', undefined, 'stay');
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    await t.tap('$flow.continue', { nights: 3 });
    await t.tap('$flow.continue', { guests: STAY.guests });
    const before = detailsShown(t).length;
    void t.surface.last.io.onTap({ action: '$flow.choose', values: { room: 'lake' } });
    await readIsOut(t);
    expect(t.at()).toBe('room_details');
    expect(detailsShown(t)).toHaveLength(before); // the garden room of the first visit is still in the store: not drawn
    gate.release();
    await t.site.idle();
    expect(detailsShown(t).at(-1)?.roomName).toBe('Lake room');
  });

  it('a read the site refuses draws no screen with a hole in it: the shell fails open to the original page', async () => {
    const t = await makeSite({ behaviour: { details: () => ({ ok: false, code: 'ROOM_GONE', reason: 'x' }) } });
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    await t.tap('$flow.continue', { nights: STAY.nights });
    await t.tap('$flow.continue', { guests: STAY.guests });
    await t.tap('$flow.choose', { room: 'garden' });
    expect(detailsShown(t)).toHaveLength(0);
    expect(t.surface.originals).toBe(1);
    expect(t.failures).toHaveLength(1);
  });
});
