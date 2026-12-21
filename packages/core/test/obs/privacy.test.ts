// R6: spans, logs and storage never carry content, PII, profile or ability values. This drives
// every port with sentinel values and then reads everything the trace bus saw, plus anything
// written to console or storage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachRuntime } from '../../src/boot';
import { FakeEngine, FakeTrace } from '../ports/fake-engine';

const SECRETS = [
  'PII-NAME-Ada-Lovelace',
  'PII-EMAIL-ada@example.test',
  'PII-ARRIVAL-14:32',
  'TEXT-QUESTION-is-breakfast-included',
  'TEXT-REQUEST-show-rooms-for-two',
  'ABILITY-fitts-0.4242',
  'PROFILE-tremor-severe',
];
const [NAME, EMAIL, ARRIVAL, QUESTION, REQUEST, ABILITY, PROFILE] = SECRETS as [
  string, string, string, string, string, string, string,
];

afterEach(() => vi.restoreAllMocks());

describe('no content in spans, logs or storage', () => {
  it('a booking, a consent, a failed presenter and a turn leave only names and timings', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const engine = new FakeEngine();
    const trace = new FakeTrace();
    // the runtime's own dialog, shown when our first presenter call throws (fallback path)
    engine.onActionConfirm = async () => true;
    engine.register({
      name: 'book_room',
      effect: 'irreversible',
      slyData: { reads: ['guestName', 'guestEmail', 'arrival'], writes: ['holdToken'] },
      execute: () => ({ bookingId: 'SB-1', guest: NAME, sly_data: { holdToken: EMAIL } }),
    });
    engine.register({ name: 'search_rooms', effect: 'read', execute: () => ({ rooms: [1, 2], note: REQUEST }) });
    engine.register({ name: 'hold_room', effect: 'write', execute: () => { throw new Error(`failed for ${NAME}`); } });
    const ports = attachRuntime(
      { engine, trace },
      {
        // the first presenter call throws, to cover the fallback span
        confirmPresenter: vi.fn().mockRejectedValueOnce(new Error(PROFILE)).mockResolvedValue(true),
        reviewDetails: (i) => ({ Guest: NAME, Action: i.action }),
        consentPresenter: async (req) => req.requestText.includes(REQUEST),
      },
    );
    const slyData = { guestName: NAME, guestEmail: EMAIL, arrival: ARRIVAL };

    await ports.queue.enqueue({ flow: 'booking', step: 'search', action: 'search_rooms', args: { note: REQUEST } });
    await ports.queue.enqueue({ flow: 'booking', step: 'review', action: 'book_room', args: { room: 'garden', fitts: ABILITY }, slyData });
    await ports.queue.enqueue({ flow: 'booking', step: 'hold', action: 'hold_room', args: { profile: PROFILE }, slyData });
    await engine.requestConsent({
      kind: 'network', phase: 'call', peerLabel: 'Seabreeze', peerOrigin: 'seabreeze.test',
      requestText: `[preset: lean, en-GB] ${REQUEST}`, est: { totalTokens: 1, costText: '$0' },
    });
    const turn = ports.turn.run(QUESTION, { slyData });
    await Promise.resolve();
    engine.streams[0]?.push({ type: 'agent.output.delta' });
    engine.streams[0]?.push({ type: 'turn.completed', result: { text: QUESTION } });
    await turn;

    expect(trace.events.length).toBeGreaterThan(5);
    const seen = JSON.stringify([trace.events, log.mock.calls, warn.mock.calls, error.mock.calls]);
    for (const secret of SECRETS) expect(seen, secret).not.toContain(secret);
    // The model reads the history, and a site's results are meant to be in it (a room list). What
    // must not be in it is anything personal that we sent or the profile.
    const history = JSON.stringify(engine.history);
    for (const secret of [NAME, EMAIL, ARRIVAL, ABILITY, PROFILE]) {
      expect(history, secret).not.toContain(secret);
    }
    const kinds = new Set(trace.events.map((e) => e['kind']));
    expect([...kinds].every((k) => typeof k === 'string' && k.startsWith('ss.'))).toBe(true);
    expect(kinds.has('ss.action')).toBe(true);
    expect(kinds.has('ss.turn')).toBe(true);
  });

  it('the port source never touches storage, console or fetch', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const dirs = ['src/ports', 'src/obs'].map((d) => new URL(`../../${d}/`, import.meta.url));
    const offenders: string[] = [];
    for (const dir of dirs) {
      for (const file of readdirSync(dir)) {
        const text = readFileSync(new URL(file, dir), 'utf8');
        if (/\b(localStorage|sessionStorage|indexedDB|console\.|fetch\(|sendBeacon)/.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
