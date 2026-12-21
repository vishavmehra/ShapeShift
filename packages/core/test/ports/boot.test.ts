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
