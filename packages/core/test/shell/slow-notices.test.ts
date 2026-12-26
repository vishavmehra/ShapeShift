// The "Slow" state in Site mode (design-doc §18, flow.md S-11; T-668, T-674, built as T-215): an action with no answer says "Working on it" at once, the
// slow words after SLOW_NOTICE_MS (1 s) and the still-working words after STILL_WORKING_MS (5 s), through the one status line. The notices stop with the
// answer, wait while the visitor's own dialog is open (the visitor, not the site, is taking the time), tell nobody to press again, and the call is made
// once and no model is asked (R2, R3). The browser proof is tests/fault/slow-notice.spec.ts (a hung book_room on the real hotel, written by B6, not run);
// this is the same behaviour at the shell, with a fake surface and a fake clock, so it runs without a browser and covers the two rules that spec does not.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLOW_NOTICE_MS, STILL_WORKING_MS } from '../../src/config/thresholds';
import { buttonsOf, enterStay, makeSite, noStayCopy, STAY, type TestSite } from './fake-site';

/** The real timer, taken before the fake clock is installed: a hash (WebCrypto) is asked for between a tap and its action, and finishes in real time. */
const realTimeout = globalThis.setTimeout;
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i += 1) await new Promise((resolve) => realTimeout(resolve, 5));
};

const said = (t: TestSite, key: string): string | undefined => t.surface.last.io.text(key);
const calls = (t: TestSite, name: string): number => t.engine.actions.ran.filter((r) => r.name === name).length;

/** A read that answers only when `release()` is called. */
function held() {
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => (release = resolve));
  return { open, release: () => release() };
}

/** Walk to the room details with the details read held: the flow is running an action and has no answer. */
async function waitingOnRead(gate: ReturnType<typeof held>): Promise<TestSite> {
  const t = await makeSite({
    behaviour: { details: async () => (await gate.open, { id: 'garden', name: 'Garden room', cancellationTerm: 'free until 2 days before', cleaningFee: 300, accessibility: [] }) },
    options: { copyFile: noStayCopy },
  });
  await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests });
  void t.surface.last.io.onTap({ action: '$flow.choose', values: { room: 'garden' } }); // not awaited: the read is held
  await until(() => t.site.store.state().phase === 'running');
  expect(t.site.store.state().phase).toBe('running');
  return t;
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => void vi.useRealTimers());

describe('an action with no answer yet', () => {
  it('says "Working on it" at once, the slow words at SLOW_NOTICE_MS and not a moment before, the still-working words at STILL_WORKING_MS', async () => {
    const gate = held();
    const t = await waitingOnRead(gate);
    expect(t.surface.status_).toBe('Working on it');
    const spoken = t.surface.statuses.length;
    vi.advanceTimersByTime(SLOW_NOTICE_MS - 1);
    expect(t.surface.statuses).toHaveLength(spoken); // nothing new yet
    vi.advanceTimersByTime(1);
    expect(t.surface.status_).toBe(said(t, 'status.slow'));
    expect(t.surface.statuses).toHaveLength(spoken + 1);
    vi.advanceTimersByTime(STILL_WORKING_MS - SLOW_NOTICE_MS - 1);
    expect(t.surface.status_).toBe(said(t, 'status.slow')); // still the slow words just before the second pause is over
    vi.advanceTimersByTime(1);
    expect(t.surface.status_).toBe(said(t, 'status.still'));
    expect(t.surface.statuses).toHaveLength(spoken + 2);
    expect(said(t, 'status.slow')).toBeTruthy();
    expect(said(t, 'status.still')).toBeTruthy();
    gate.release();
    await t.site.idle();
  });

  it('the notices say wait and keep the page open; they never tell the visitor to press again (R3)', async () => {
    const gate = held();
    const t = await waitingOnRead(gate);
    vi.advanceTimersByTime(STILL_WORKING_MS);
    const words = [said(t, 'status.slow'), said(t, 'status.still')].join(' ');
    expect(words).toMatch(/wait/i);
    expect(words).not.toMatch(/again|retry|press|tap|click|refresh|reload/i);
    gate.release();
    await t.site.idle();
  });

  it('the answer stops them: the status line is cleared and no later notice ever comes', async () => {
    const gate = held();
    const t = await waitingOnRead(gate);
    vi.advanceTimersByTime(SLOW_NOTICE_MS);
    gate.release();
    await t.site.idle();
    expect(t.surface.status_).toBeNull();
    const spoken = t.surface.statuses.length;
    vi.advanceTimersByTime(STILL_WORKING_MS * 3);
    expect(t.surface.statuses).toHaveLength(spoken);
    expect(t.failures).toEqual([]);
  });

  it('a quick answer never says the slow words at all', async () => {
    const gate = held();
    const t = await waitingOnRead(gate);
    vi.advanceTimersByTime(SLOW_NOTICE_MS - 1);
    gate.release();
    await t.site.idle();
    vi.advanceTimersByTime(STILL_WORKING_MS);
    expect(t.surface.statuses.map(String)).not.toContain(said(t, 'status.slow'));
    expect(t.surface.statuses.map(String)).not.toContain(said(t, 'status.still'));
  });

  it('the call is made once while the visitor waits, and no model is asked (R2, R3)', async () => {
    const gate = held();
    const t = await waitingOnRead(gate);
    vi.advanceTimersByTime(STILL_WORKING_MS);
    expect(calls(t, 'get_room_details')).toBe(1);
    expect(t.engine.streamCalls).toEqual([]);
    gate.release();
    await t.site.idle();
    expect(calls(t, 'get_room_details')).toBe(1);
  });
});

describe('while the visitor has the runtime\'s dialog open', () => {
  it('the site is not slow, the visitor is: no notice at 1 s or 5 s, and a write is not run until they answer', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    await enterStay(t);
    await t.tap('$flow.choose', { room: 'garden' });
    expect(buttonsOf(t.surface.last.plan)).toContain('$flow.hold_room');
    const asked = t.host.requests;
    t.host.present = (request) => (asked.push(request), new Promise<never>(() => undefined)); // the dialog stays open: the visitor is still deciding
    void t.surface.last.io.onTap({ action: '$flow.hold_room' });
    await until(() => t.host.requests.length > 0);
    expect(t.host.requests).toHaveLength(1);
    const spoken = t.surface.statuses.length;
    vi.advanceTimersByTime(STILL_WORKING_MS * 2);
    expect(t.surface.statuses.slice(spoken).map(String)).toEqual([]);
    expect(calls(t, 'hold_room')).toBe(0);
  }, 30_000);
});
