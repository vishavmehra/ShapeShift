import { describe, expect, it, vi } from 'vitest';
import { attachRuntime } from '../../src/boot';
import { PARTNER_ABANDON_MS } from '../../src/config/thresholds';
import type {
  ConfirmPresenter,
  ConsentPresenter,
  RuntimeConfirmHandler,
  RuntimeConsentHandler,
  RuntimeConsentInfo,
} from '../../src/types/presenter';
import { FakeEngine, FakeTrace } from './fake-engine';
import { FakeHost } from './fake-dialog';

const consentInfo: RuntimeConsentInfo = {
  kind: 'network', phase: 'call', peerLabel: 'Seabreeze', peerOrigin: 'seabreeze.test',
  requestText: '[preset: lean, en-GB] hi', est: { totalTokens: 1, costText: '$0' },
};

/** What boot() hands back after mountApp has installed its DEFAULT handlers (seams.txt §3.1). */
function booted() {
  const engine = new FakeEngine();
  const runtimeConfirm: RuntimeConfirmHandler = vi.fn(async () => true);
  const runtimeConsent: RuntimeConsentHandler = vi.fn(async () => 'allow' as const);
  engine.onActionConfirm = runtimeConfirm;
  engine.onConsent = runtimeConsent;
  const trace = new FakeTrace();
  return { engine, trace, runtimeConfirm, runtimeConsent, handle: { engine, trace } };
}

describe('attachRuntime', () => {
  it('refuses an engine that lacks a seam, naming seams only', () => {
    expect(() => attachRuntime({ engine: {}, trace: {} })).toThrow(/CONFIG: runtime engine lacks actions\.prepare/);
    const noAsk = Object.create(new FakeEngine(), { askVisitor: { value: undefined } }) as unknown;
    expect(() => attachRuntime({ engine: noAsk, trace: {} })).toThrow(/lacks askVisitor$/);
  });

  it('replaces the handlers boot() installed, so it must run after boot()', () => {
    const b = booted();
    const confirmPresenter: ConfirmPresenter = async () => true;
    attachRuntime(b.handle, { confirmPresenter, reviewDetails: () => ({}) });
    expect(b.engine.onActionConfirm).not.toBe(b.runtimeConfirm);
    expect(b.engine.onConsent).not.toBe(b.runtimeConsent);
  });

  it('keeps the runtime confirm dialog when no presenter is given, but still closes consent', async () => {
    const b = booted();
    attachRuntime(b.handle);
    expect(b.engine.onActionConfirm).toBe(b.runtimeConfirm);
    (b.runtimeConsent as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    expect(await b.engine.onConsent?.(consentInfo)).toBe('decline');
  });

  it('detach puts the runtime handlers back', () => {
    const b = booted();
    const ports = attachRuntime(b.handle, { confirmPresenter: async () => true, reviewDetails: () => ({}) });
    ports.detach();
    expect(b.engine.onActionConfirm).toBe(b.runtimeConfirm);
    expect(b.engine.onConsent).toBe(b.runtimeConsent);
  });

  it('S3-2: detach with no runtime consent handler leaves a decline-all one, never none (the runtime allows with none)', async () => {
    const b = booted();
    b.engine.onConsent = null;
    const ports = attachRuntime(b.handle, { consentPresenter: async () => true });
    expect(await b.engine.requestConsent(consentInfo)).toBe('allow');
    ports.detach();
    expect(typeof b.engine.onConsent).toBe('function');
    expect(await b.engine.requestConsent(consentInfo)).toBe('decline');
    ports.detach(); // twice is harmless
    expect(await b.engine.requestConsent(consentInfo)).toBe('decline');
  });

  it('S3-2: detach with a saved runtime handler still puts that one back', () => {
    const b = booted();
    const ports = attachRuntime(b.handle, { consentPresenter: async () => true });
    ports.detach();
    expect(b.engine.onConsent).toBe(b.runtimeConsent);
  });

  it('S3-15: an abandoned turn closes the open dialog', async () => {
    vi.useFakeTimers();
    try {
      const b = booted();
      const host = new FakeHost();
      const ports = attachRuntime(b.handle, { dialogHost: () => host });
      const p = ports.turn.run('slow peer');
      await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
      expect(await p).toEqual({ status: 'abandoned' });
      expect(host.dismissed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('S3-12: the span for a direct action names only an action the runtime registered', async () => {
    const b = booted();
    b.engine.register({ name: 'search_rooms', effect: 'read', execute: () => ({ rooms: [] }) });
    const ports = attachRuntime(b.handle);
    ports.spans.note('ss.action', { action: 'Ada Lovelace' });
    ports.spans.note('ss.action', { action: 'search_rooms' }); // not yet seen by the port
    await ports.runDirect('search_rooms' as never, {});
    await ports.runDirect('nobody' as never, {});
    const named = b.trace.events.filter((e) => e['kind'] === 'ss.action').map((e) => e['action']);
    expect(named).toContain('search_rooms');
    expect(named).not.toContain('Ada Lovelace');
    expect(named).not.toContain('nobody');
    expect(JSON.stringify(b.trace.events)).not.toMatch(/Ada/);
  });

  it('threads the timeouts and vetRequest through to the handlers', async () => {
    const b = booted();
    const consentPresenter = vi.fn<ConsentPresenter>(async () => true);
    attachRuntime(b.handle, { consentPresenter, vetRequest: () => false, consentTimeoutMs: 5 });
    expect(await b.engine.onConsent?.(consentInfo)).toBe('decline');
    expect(consentPresenter).not.toHaveBeenCalled();
  });
});

describe('which confirms may ask (D-76, D-79)', () => {
  const home = { action: 'hold_room', description: 'd', origin: 'https://hotel.test', effect: 'write', arguments: {} } as const;
  const peer = { ...home, origin: 'https://taxi.test' } as const;
  const wire = (over: Partial<Parameters<typeof attachRuntime>[1]> = {}) => {
    const b = booted();
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const ports = attachRuntime(b.handle, { confirmPresenter: presenter, reviewDetails: () => ({}), ...over });
    const ask = (item: typeof home | typeof peer) => b.engine.askVisitor(() => b.engine.onActionConfirm([item]));
    return { ...b, ports, presenter, ask };
  };

  it('the page origin comes from the runtime\'s own top network, so a peer\'s item is declined', async () => {
    const t = wire({});
    const turn = t.ports.turn.run('hello');
    await Promise.resolve();
    expect(await t.ask(home)).toBe(true);
    expect(await t.ask(peer)).toBe(false);
    t.engine.streams[0]?.push({ type: 'turn.completed', result: {} });
    await turn;
  });

  it('an allowed peer is asked; an explicit page origin wins over the runtime\'s', async () => {
    const t = wire({ allowedPeers: ['https://taxi.test'] });
    const turn = t.ports.turn.run('hello');
    await Promise.resolve();
    expect(await t.ask(peer)).toBe(true);
    expect(t.presenter.mock.calls[0]?.[0][0]).toMatchObject({ foreign: true, site: 'https://taxi.test' });
    t.engine.streams[0]?.push({ type: 'turn.completed', result: {} });
    await turn;
    const other = wire({ pageOrigin: 'https://elsewhere.test' });
    const t2 = other.ports.turn.run('hello');
    await Promise.resolve();
    expect(await other.ask(home)).toBe(false);
    other.engine.streams[0]?.push({ type: 'turn.completed', result: {} });
    await t2;
  });

  it('a confirm with no tap in flight and no current turn is declined, and says so in the trace', async () => {
    const t = wire();
    expect(await t.ask(home)).toBe(false);
    expect(t.presenter).not.toHaveBeenCalled();
    expect(t.trace.events.at(-1)).toMatchObject({ kind: 'ss.fallback', reason: 'stale_turn' });
  });

  it('a turn the port abandoned is no longer a reason to ask', async () => {
    vi.useFakeTimers();
    try {
      const t = wire({ dialogHost: () => new FakeHost() });
      const turn = t.ports.turn.run('slow peer');
      await vi.advanceTimersByTimeAsync(0);
      expect(await t.ask(home)).toBe(true);
      await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
      expect(await turn).toEqual({ status: 'abandoned' });
      expect(await t.ask(home)).toBe(false); // the runtime still runs it; its late confirm is refused
    } finally {
      vi.useRealTimers();
    }
  });

  it('a tap is never stale, and its in-flight mark ends with it', async () => {
    const t = wire();
    t.engine.register({ name: 'hold_room', effect: 'write', execute: () => ({ holdId: 'H-1' }) });
    expect((await t.ports.runDirect('hold_room', {})).receipt.status).toBe('succeeded');
    expect(await t.ask(home)).toBe(false);
  });

  it('confirmWrite, which the site\'s gate calls inside a model turn, follows the same rule', async () => {
    const t = wire();
    expect(await t.ports.confirmWrite?.(home)).toBe(false);
    const turn = t.ports.turn.run('hello');
    await Promise.resolve();
    expect(await t.ports.confirmWrite?.(home)).toBe(true);
    t.engine.streams[0]?.push({ type: 'turn.completed', result: {} });
    await turn;
  });

  it('a site whose own chat starts turns the port cannot see opts out, and the rest still applies', async () => {
    const t = wire({ untrackedTurns: true });
    expect(await t.ask(home)).toBe(true);
    expect(await t.ask(peer)).toBe(false);
  });

  it('untrackedTurns as a function is read at each confirm (B-078): a dialog with no turn running is stale, one during a turn is asked', async () => {
    let running = false;
    const t = wire({ untrackedTurns: () => running });
    expect(await t.ask(home)).toBe(false); // no turn is running: stale, declined
    running = true;
    expect(await t.ask(home)).toBe(true);
    running = false;
    expect(await t.ask(home)).toBe(false); // read again, not once at attach
  });
});

describe('the whole path through the ports (fake runtime)', () => {
  function site() {
    const b = booted();
    const confirmPresenter = vi.fn<ConfirmPresenter>(async () => true);
    const book = vi.fn(() => ({ bookingId: 'SB-4821', nights: 2 }));
    b.engine.register({ name: 'book_room', effect: 'irreversible', slyData: { reads: ['guestName'] }, execute: book });
    b.engine.register({ name: 'search_rooms', effect: 'read', execute: () => ({ rooms: [1, 2] }) });
    const ports = attachRuntime(b.handle, { confirmPresenter, reviewDetails: (i) => ({ Action: i.action }) });
    return { ...b, ports, confirmPresenter, book };
  }

  it('a tap: queue -> runDirect -> our confirm presenter -> the site action, once, with sly_data', async () => {
    const s = site();
    const job = { flow: 'booking', step: 'review', action: 'book_room', args: { room: 'garden' }, slyData: { guestName: 'Ada' } };
    const out = await s.ports.queue.enqueue(job);
    expect(s.confirmPresenter).toHaveBeenCalledTimes(1);
    expect(s.confirmPresenter.mock.calls[0]?.[0]).toEqual([
      { action: 'book_room', effect: 'irreversible', site: 'https://hotel.test', reviewDetails: { Action: 'book_room' } },
    ]);
    expect(out.receipt).toMatchObject({ status: 'succeeded', output: { bookingId: 'SB-4821', nights: 2 } });
    expect(s.engine.actions.ran[0]?.slyData).toEqual({ guestName: 'Ada' });
    // a double activation runs nothing
    expect((await s.ports.queue.enqueue(job)).duplicate).toBe(true);
    expect(s.book).toHaveBeenCalledTimes(1);
  });

  it('the model-tool path: a presenter "No" through engine.askVisitor stops the action', async () => {
    const s = site();
    s.confirmPresenter.mockResolvedValue(false);
    const out = await s.ports.queue.enqueue({ flow: 'f', step: 's', action: 'book_room', args: {} });
    expect(out.receipt.status).toBe('cancelled');
    expect(s.book).not.toHaveBeenCalled();
  });

  it('an undo plus the new write (D-67, D-91): one presenter call, the undo marked disclosed, both run in order', async () => {
    const s = site();
    s.engine.register({ name: 'release_hold', effect: 'write', execute: () => ({ ok: true }) });
    s.engine.register({ name: 'hold_room', effect: 'write', execute: () => ({ holdId: 'H-2' }) });
    const out = await s.ports.queue.enqueue({
      flow: 'f', step: 'hold', action: 'hold_room', args: { room: 'garden' },
      first: { action: 'release_hold', args: { holdId: 'H-1' } },
    });
    expect(s.confirmPresenter).toHaveBeenCalledTimes(1);
    const asked = s.confirmPresenter.mock.calls[0]?.[0] ?? [];
    expect(asked.map((i) => i.action)).toEqual(['release_hold', 'hold_room']);
    expect(asked.map((i) => i.disclosed === true)).toEqual([true, false]);
    expect(out.receipt.status).toBe('succeeded');
    expect(s.engine.actions.ran.map((r) => r.name)).toEqual(['release_hold', 'hold_room']);
  });

  it('a read needs no confirmation', async () => {
    const s = site();
    const out = await s.ports.queue.enqueue({ flow: 'f', step: 'search', action: 'search_rooms', args: {} });
    expect(out.receipt.status).toBe('succeeded');
    expect(s.confirmPresenter).not.toHaveBeenCalled();
  });

  it('consent: Decline blocks the peer through the runtime\'s own fail-open requestConsent', async () => {
    const s = site();
    expect(await s.engine.requestConsent(consentInfo)).toBe('allow'); // runtime default handler answers allow
    attachRuntime(s.handle, { consentPresenter: async () => undefined as never });
    expect(await s.engine.requestConsent(consentInfo)).toBe('decline');
  });

  it('turns go through the turn port with the lock', async () => {
    const s = site();
    const p = s.ports.turn.run('hello');
    await Promise.resolve();
    s.engine.streams[0]?.push({ type: 'turn.completed', result: { text: 'hi' } });
    expect(await p).toEqual({ status: 'completed', result: { text: 'hi' } });
  });
});

describe('D-158: a button a model proposed cannot write (whole path, fake runtime)', () => {
  function hotel(over: { declineModelWrites?: boolean } = {}) {
    const b = booted();
    const confirmPresenter = vi.fn<ConfirmPresenter>(async () => true);
    const hold = vi.fn(() => ({ holdId: 'H-1' }));
    const ref = b.engine.register({ name: 'hold_room', effect: 'write', execute: hold });
    const ports = attachRuntime(b.handle, { confirmPresenter, reviewDetails: (i) => ({ Action: i.action }), untrackedTurns: true, ...over }); // the sites' own chat starts turns the port cannot see
    return { ...b, ports, confirmPresenter, hold, ref };
  }
  /** What the runtime does for a proposed button the visitor presses: prepare, then execute with the engine's own confirm (engine.js:540). */
  const press = (s: ReturnType<typeof hotel>) =>
    s.engine.actions.execute(s.engine.actions.prepare({ action: s.ref, arguments: {} }), s.engine.onActionConfirm as never, 'inv-1');

  it('declines it before any dialog: the site code never runs and nothing is asked', async () => {
    const s = hotel({ declineModelWrites: true });
    expect(await press(s)).toBeNull();
    expect(s.confirmPresenter).not.toHaveBeenCalled();
    expect(s.hold).not.toHaveBeenCalled();
    expect(s.trace.events).toContainEqual(expect.objectContaining({ kind: 'ss.fallback', reason: 'model_write' }));
  });

  it('the model-free flow still books: one dialog, the action runs once', async () => {
    const s = hotel({ declineModelWrites: true });
    const out = await s.ports.queue.enqueue({ flow: 'f', step: 'hold', action: 'hold_room', args: {} });
    expect(s.confirmPresenter).toHaveBeenCalledTimes(1);
    expect(out.receipt.status).toBe('succeeded');
    expect(s.hold).toHaveBeenCalledTimes(1);
  });

  it('a site that keeps write tools (the taxi) leaves it off: the same press gets its dialog and runs on Yes', async () => {
    const s = hotel();
    const receipts = await press(s);
    expect(s.confirmPresenter).toHaveBeenCalledTimes(1);
    expect(receipts?.[0]?.status).toBe('succeeded');
  });
});
