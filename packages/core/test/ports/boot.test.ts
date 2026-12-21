import { describe, expect, it, vi } from 'vitest';
import { attachRuntime } from '../../src/boot';
import type {
  ConfirmPresenter,
  ConsentPresenter,
  RuntimeConfirmHandler,
  RuntimeConsentHandler,
  RuntimeConsentInfo,
} from '../../src/types/presenter';
import { FakeEngine, FakeTrace } from './fake-engine';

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
