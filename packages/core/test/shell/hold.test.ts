// The hold warning in Site mode (WCAG 2.2.1 Timing Adjustable, flow.md S-54; D-109, D-113, D-117, D-145).
// Real hotel flow, fake engine, fake clock. Every screen after the hold carries its status line and More time;
// one assertive alert at the warning (never a new screen, so never a focus move); More time runs the extend
// action through the one dialog and draws the same page again with the new time and focus kept on its button;
// at expiry one "ended" alert and a way out. No model anywhere (R2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenNode } from '../../src/types';
import { GUEST, makeSite, toGuest, toReview, type TestSite } from './fake-site';

const T0 = Date.parse('2027-01-01T10:00:00Z');
const MIN = 60_000;
let clock = T0;
let visible: (() => void) | undefined;
const options = () => ({ now: () => clock, onVisible: (look: () => void) => ((visible = look), () => undefined) });
/** The clock moves first, then the timers that were due fire (the watch reads the clock when its timer fires). */
const at = (ms: number): void => {
  const by = ms - (clock - T0);
  clock = T0 + ms;
  vi.advanceTimersByTime(by);
};
const isMore = (n: ScreenNode): boolean => n.c === 'ss-button' && n.bind?.action === '$flow.extend';
const isStatus = (n: ScreenNode): boolean => n.c === 'ss-text-block' && n.text === 'hold.until';
const said = (t: TestSite): string[] => t.surface.alerts.flatMap((a) => (a === null ? [] : [String(a)]));
const heldSite = async (): Promise<TestSite> => {
  const t = await makeSite({ options: options() });
  await toGuest(t);
  return t;
};

beforeEach(() => {
  clock = T0;
  visible = undefined;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => vi.useRealTimers());

describe('the plan: status line and More time on every screen while a hold stands', () => {
  it('none before the hold; both straight after it, bound to the extend intent and the hold\'s expiry', async () => {
    const t = await heldSite();
    expect(t.at()).toBe('guest_details');
    const before = t.surface.shown.filter((s) => s.plan.step !== 'guest_details' && s.plan.step !== 'review');
    expect(before.length).toBeGreaterThan(0);
    for (const s of before) expect(s.plan.nodes.some(isMore) || s.plan.nodes.some(isStatus)).toBe(false);
    const nodes = t.surface.last.plan.nodes;
    expect(nodes.filter(isMore)).toHaveLength(1);
    expect(nodes.find(isStatus)?.params).toEqual({ D1: '$data.hold_room.expiresAt' });
  });

  it('the review keeps them too; the result does not (an extend is refused there)', async () => {
    const t = await makeSite({ options: options() });
    await toReview(t);
    expect(t.surface.last.plan.step).toBe('review');
    expect(t.surface.last.plan.nodes.some(isMore)).toBe(true);
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(t.surface.last.plan.nodes.some(isMore) || t.surface.last.plan.nodes.some(isStatus)).toBe(false);
  });
});

describe('the warning', () => {
  it('one alert at two minutes left, with the minutes; no new screen, so focus does not move', async () => {
    const t = await heldSite();
    const shown = t.surface.shown.length;
    at(12 * MIN + 59_000);
    expect(said(t)).toEqual([]);
    at(13 * MIN);
    expect(said(t)).toEqual(['Your room is held for 2 more minutes. Choose More time to keep it.']);
    at(14 * MIN);
    expect(said(t)).toHaveLength(1); // once
    expect(t.surface.shown).toHaveLength(shown);
    expect(t.failures).toEqual([]);
  });

  it('a tab that comes back in the last minute reads it in the singular', async () => {
    const t = await heldSite();
    clock = T0 + 14 * MIN + 10_000; // no timer ran; 50 seconds are left
    visible?.();
    expect(said(t)).toEqual(['Your room is held for 1 more minute. Choose More time to keep it.']);
  });

  it('a tab that slept through the whole warning goes straight to "ended" when it comes back, once', async () => {
    const t = await heldSite();
    clock = T0 + 20 * MIN; // no timer ran
    visible?.();
    visible?.();
    expect(said(t)).toEqual(['Your hold on this room has ended.']);
  });
});

describe('More time', () => {
  it('asks once, runs the extend action, draws the same page again with the new time, focus kept on the button', async () => {
    const t = await heldSite();
    at(13 * MIN);
    const dialogs = t.host.requests.length;
    const shown = t.surface.shown.length;
    expect(await t.tap('$flow.extend')).toBe(true);
    expect(t.host.requests).toHaveLength(dialogs + 1);
    expect(t.engine.actions.ran.map((r) => r.name)).toContain('extend_hold');
    expect(t.surface.shown).toHaveLength(shown + 1);
    const again = t.surface.last;
    expect(again.plan.step).toBe('guest_details');
    expect(again.io.redraw).toEqual({ focusAction: 'extend' }); // the commit puts focus back on More time, not on the h1 (D-117)
    expect(again.plan.nodes.find(isStatus)?.params).toEqual({ D1: '$data.extend_hold.expiresAt' }); // the newest time (D-145a)
    expect(t.surface.alerts.at(-1)).toBeNull(); // "2 more minutes" is no longer true
    expect(t.failures).toEqual([]);
  });

  it('each extension warns again at its own new time, once', async () => {
    const t = await heldSite();
    at(13 * MIN);
    await t.tap('$flow.extend'); // the fake extends to 10:30
    at(27 * MIN + 1);
    expect(said(t)).toHaveLength(1);
    at(28 * MIN);
    expect(said(t)).toHaveLength(2);
    at(29 * MIN);
    expect(said(t)).toHaveLength(2);
  });

  it('a No at the dialog extends nothing and leaves the screen and the warning as they were', async () => {
    const t = await heldSite();
    at(13 * MIN);
    const shown = t.surface.shown.length;
    t.host.answer = 'decline';
    await t.tap('$flow.extend');
    expect(t.engine.actions.ran.map((r) => r.name)).not.toContain('extend_hold');
    expect(t.surface.shown).toHaveLength(shown);
    expect(said(t)).toHaveLength(1);
  });

  it('with no hold standing the press is refused and nothing runs', async () => {
    const t = await makeSite({ options: options() });
    const ran = t.engine.actions.ran.length;
    expect(await t.tap('$flow.extend')).toBe(false);
    expect(t.engine.actions.ran).toHaveLength(ran);
    expect(t.host.requests).toHaveLength(0);
  });
});

describe('the end', () => {
  it('at expiry one "ended" alert and a screen change to choose the room again (the new h1 takes focus)', async () => {
    const t = await heldSite();
    at(13 * MIN);
    const shown = t.surface.shown.length;
    at(15 * MIN);
    expect(said(t)).toEqual(['Your room is held for 2 more minutes. Choose More time to keep it.', 'Your hold on this room has ended.']);
    expect(t.at()).toBe('choose_room');
    await t.site.idle();
    expect(t.surface.shown.length).toBeGreaterThan(shown);
    expect(t.surface.last.plan.step).toBe('choose_room');
    expect(t.surface.last.plan.nodes.some(isMore)).toBe(false); // the hold is over: More time goes
    at(40 * MIN);
    expect(said(t)).toHaveLength(2);
  });

  it('the hold ends while the booking dialog is open: after "yes" is refused the way out opens and "ended" is said, once, where it can be heard', async () => {
    let booked = 0;
    // The first booking is refused (the hold ended); the second, from the new hold, goes through.
    const book = () => (++booked === 1 ? { ok: false, code: 'HOLD_ENDED', reason: 'The hold ended.' } : { bookingId: 'SB-2', total: 5700, status: 'confirmed' });
    const hold = () => ({ holdId: `H-${clock}`, expiresAt: new Date(clock + 15 * MIN).toISOString() });
    const t = await makeSite({ behaviour: { book, hold }, options: options() });
    await toReview(t);
    // The visitor is still in the dialog when the time runs out; the booking has begun, so nothing is said yet.
    t.host.answer = () => (at(16 * MIN), 'accept');
    await t.tap('$flow.book_room');
    await t.site.idle();
    expect(t.at()).toBe('choose_room'); // the refusal landed: choose the room again, hold again
    expect(t.surface.last.plan.step).toBe('choose_room');
    expect(said(t).filter((w) => w === 'Your hold on this room has ended.')).toHaveLength(1); // after the dialog closed, where it is heard
    // ...and the offer works: a new hold, a second booking, once.
    t.host.answer = 'accept';
    await t.tap('$flow.choose', { room: 'garden' });
    await t.tap('$flow.hold_room');
    await t.tap('$flow.continue', { ...GUEST });
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(t.engine.actions.ran.filter((r) => r.name === 'book_room')).toHaveLength(2); // one refused, one booked; never retried by us (R3)
  });

  it('booking begun: the warning that was up is withdrawn and the end never comes', async () => {
    const t = await makeSite({ options: options() });
    await toReview(t);
    at(13 * MIN);
    expect(said(t)).toHaveLength(1);
    await t.tap('$flow.book_room');
    expect(t.surface.alerts.at(-1)).toBeNull();
    at(16 * MIN);
    expect(said(t)).toHaveLength(1);
    expect(t.at()).toBe('result');
  });

  it('stopping the shell clears the region and the timer', async () => {
    const t = await heldSite();
    at(13 * MIN);
    t.site.stop();
    expect(t.surface.alerts.at(-1)).toBeNull();
    at(16 * MIN);
    expect(said(t)).toHaveLength(1);
  });
});
