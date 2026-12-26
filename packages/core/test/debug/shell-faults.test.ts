// The shell-layer `?ss_fault` faults (debug/shell-faults.ts; T-392, T-423): one family per describe, each proved at the seam it is applied at, with its negative
// (no fault, another fault, the other scope, a build that does not allow faults). The last describe builds the real entry with the production flag: no fault code is in it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { summariseAxe } from '../../src/audit/axe-runner';
import type { AxeResultsLike } from '../../src/audit/axe-runner';
import { installFaults } from '../../src/debug/install-fault';
import { faultBackend, faultConfirm, faultSandbox, faultTurn } from '../../src/debug/shell-faults';
import { createAskGauge } from '../../src/ports/ask-guards';
import { createConfirmHandler } from '../../src/ports/confirm-port';
import type { RuntimeTurnStream } from '../../src/ports/runtime-engine';
import { createTurnPort } from '../../src/ports/turn-port';
import type { Backend, StoredProfile } from '../../src/profile/idb';
import { createProfileStore } from '../../src/profile/store';
import type { IsoDate, NeedsProfile } from '../../src/types';
import type { ConfirmPresenter, RuntimeConfirmItem } from '../../src/types/presenter';
import { asEngine, FakeEngine } from '../ports/fake-engine';

/** The page names `fault` (or none); the build allows faults unless `allowed` is false. Returns what is in force. */
function page(fault: string | null, allowed = true) {
  vi.stubGlobal('__SS_ALLOW_FAULTS__', allowed);
  const host = { location: { search: fault === null ? '' : `?ss_fault=${fault}`, origin: 'https://hotel.test' }, fetch: vi.fn() as unknown as typeof fetch };
  return installFaults(host);
}
afterEach(() => {
  vi.useRealTimers();
  page(null, false); // no fault in force for the next test
  vi.unstubAllGlobals();
});

const CLEAN: AxeResultsLike = { violations: [], incomplete: [], passes: [{}] };
const sandboxOf = () => {
  const runAxe = vi.fn(() => Promise.resolve(CLEAN));
  return { runAxe: runAxe as (frame: never) => Promise<AxeResultsLike>, real: runAxe };
};

describe('audit_fail and audit_fail_peer: the live audit finds a violation', () => {
  it.each([
    ['audit_fail', 'site', true],
    ['audit_fail_peer', 'peer', true],
    ['audit_fail', 'peer', false],
    ['audit_fail_peer', 'site', false],
    [null, 'site', false],
    ['turn_throw', 'peer', false],
  ] as const)('?ss_fault=%s on the %s sandbox: %s', async (fault, scope, fails) => {
    page(fault);
    const sandbox = sandboxOf();
    expect(faultSandbox(sandbox, scope)).toBe(sandbox);
    const results = await sandbox.runAxe(undefined as never);
    expect(summariseAxe(results).check.violations, 'what the gate counts').toBe(fails ? 1 : 0);
    expect(sandbox.real.mock.calls.length > 0, 'the real axe ran').toBe(!fails);
  });

  it('a build that does not allow faults leaves the sandbox alone, even if the flag is flipped after the page was read', async () => {
    page('audit_fail');
    vi.stubGlobal('__SS_ALLOW_FAULTS__', false);
    const sandbox = sandboxOf();
    const before = sandbox.runAxe;
    faultSandbox(sandbox, 'site');
    expect(sandbox.runAxe).toBe(before);
  });
});

const NEEDS: NeedsProfile = { v: 1, needs: {}, preset: 'large-simple', share: true, updated: '2026-12-22' as IsoDate };
function healthy(): Backend & { held: StoredProfile | null } {
  const b = {
    held: null as StoredProfile | null,
    read: () => Promise.resolve(b.held),
    write: (entry: StoredProfile) => Promise.resolve(void (b.held = entry)),
    destroy: () => Promise.resolve(void (b.held = null)),
  };
  return b;
}

describe('idb_down: the profile database is unusable', () => {
  it('every call of the backend rejects, and no database at all stays no database', async () => {
    page('idb_down');
    const backend = faultBackend(healthy());
    await expect(backend?.read()).rejects.toThrow();
    await expect(backend?.write({} as StoredProfile)).rejects.toThrow();
    await expect(backend?.destroy()).rejects.toThrow();
    expect(faultBackend(null)).toBeNull();
  });

  it('the store goes to memory and says nothing was written: the profile still works for this page', async () => {
    page('idb_down');
    const store = createProfileStore({ backend: faultBackend(healthy()), subtle: globalThis.crypto.subtle });
    expect(await store.save(NEEDS)).toEqual({ ok: true, persisted: false });
    expect(store.state()).toEqual({ mode: 'memory', reason: 'unavailable' });
    expect(store.current()?.preset).toBe('large-simple');
  });

  it('another fault, no fault, or a build that does not allow it: the backend is the real one', () => {
    const real = healthy();
    for (const [fault, allowed] of [[null, true], ['confirm_throw', true], ['idb_down', false]] as const) {
      page(fault, allowed);
      expect(faultBackend(real)).toBe(real);
    }
  });
});

describe('confirm_throw: the SHAPESHIFT presenter throws', () => {
  const item: RuntimeConfirmItem = { action: 'book_room' as never, description: 'Books a room', origin: 'https://hotel.test', effect: 'irreversible', arguments: {} };
  const handlerFor = (presenter: ConfirmPresenter, runtime: boolean) => {
    const fallback = vi.fn(() => Promise.resolve(runtime));
    return { fallback, handler: createConfirmHandler({ presenter, reviewDetails: () => ({}), fallback, pageOrigin: () => 'https://hotel.test' }) };
  };

  it('the port shows the runtime\'s own dialog instead, its answer decides, and our presenter is never reached', async () => {
    page('confirm_throw');
    for (const runtime of [true, false]) {
      const presenter = vi.fn<ConfirmPresenter>(() => Promise.resolve(true));
      const { handler, fallback } = handlerFor(presenter, runtime);
      expect(await handler([item])).toBe(runtime);
      expect(fallback).toHaveBeenCalledTimes(1);
      expect(presenter).not.toHaveBeenCalled();
    }
  });

  it('without the fault the presenter answers and the runtime dialog is not shown', async () => {
    for (const [fault, allowed] of [[null, true], ['turn_throw', true], ['confirm_throw', false]] as const) {
      page(fault, allowed);
      const presenter = vi.fn<ConfirmPresenter>(() => Promise.resolve(true));
      const { handler, fallback } = handlerFor(presenter, false);
      expect(await handler([item])).toBe(true);
      expect(fallback).not.toHaveBeenCalled();
      expect(faultConfirm(presenter)).toBe(presenter);
    }
  });
});

describe('turn_throw and turn_late: the stream of a Concierge turn', () => {
  const portOf = () => {
    const engine = new FakeEngine();
    return { engine, port: createTurnPort({ engine: asEngine(engine), gauge: createAskGauge() }) };
  };

  it('turn_throw: the port says failed, asks no model, and the lock is free for the next question', async () => {
    const { engine, port } = portOf();
    page('turn_throw');
    expect(await port.run('Is breakfast included?')).toEqual({ status: 'failed' });
    expect(engine.streamCalls).toEqual([]);
    page(null);
    const next = port.run('And parking?');
    await vi.waitFor(() => expect(engine.streams).toHaveLength(1));
    engine.streams[0]?.push({ type: 'turn.completed', result: { text: 'ok' } });
    expect(await next).toEqual({ status: 'completed', result: { text: 'ok' } });
  });

  it('turn_late: nothing arrives until the turn is let go; then the late answer is dropped, never shown', async () => {
    vi.useFakeTimers(); // the port's silence and slow timers are fake: nothing waits for real, and a flush runs the stream's microtasks
    const { engine, port } = portOf();
    page('turn_late');
    const seen: string[] = [];
    const turn = port.run('Is breakfast included?', {}, { onEvent: (e) => seen.push(e.type) });
    await vi.advanceTimersByTimeAsync(0);
    expect(port.isCurrent()).toBe(true);
    expect(seen).toEqual([]);
    expect(port.abandon()).toBe(true);
    expect(await turn).toEqual({ status: 'abandoned' });
    await vi.advanceTimersByTimeAsync(0); // the late events run after the cancel
    expect(seen, 'a late answer reaches no handler').toEqual([]);
    expect(engine.streamCalls, 'no model was asked').toEqual([]);
  });

  it('faultTurn alone: the real stream is opened when no turn fault is named, or the build does not allow one', () => {
    const real = { steer: () => true, [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true, value: undefined }) }) } as RuntimeTurnStream;
    for (const [fault, allowed] of [[null, true], ['idb_down', true], ['turn_throw', false], ['turn_late', false]] as const) {
      page(fault, allowed);
      expect(faultTurn(() => real)).toBe(real);
    }
  });
});

describe('production: no fault code is in the shipped bundle', () => {
  const ENTRY = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
  const SOURCE = fileURLToPath(new URL('../../src/debug/shell-faults.ts', import.meta.url));
  const bundle = async (flag: 'true' | 'false'): Promise<string> => {
    const out = await build({ entryPoints: [ENTRY], bundle: true, write: false, minify: true, legalComments: 'none', format: 'esm', platform: 'browser', target: 'es2022', define: { __SS_ALLOW_FAULTS__: flag, __SS_DEBUG__: 'false' }, logLevel: 'silent' });
    return out.outputFiles[0]?.text ?? '';
  };
  // Words only these wrappers carry (the fetch-layer faults of fault.ts keep their own words in every build: that is their file, not this one).
  const MARKERS = ['IndexedDB is down', 'the dialog presenter threw', 'streamTurn threw'];

  it('with the production flag none of the wrappers\' words is in the bundle', async () => {
    const code = await bundle('false');
    for (const marker of MARKERS) expect(code, marker).not.toContain(marker);
    expect(code).not.toContain('ss_fault'); // installFaults folds to "no fault" as well: fault.ts and its words go with it (test/debug/fault-fold.test.ts)
  }, 120_000);

  it('with a local build they are (so the check above can fail)', async () => {
    const code = await bundle('true');
    for (const marker of MARKERS) expect(code, marker).toContain(marker);
  }, 120_000);

  it('every wrapper reads the build flag the closed way before anything else', () => {
    const code = readFileSync(SOURCE, 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    expect(code.match(/typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__/g)).toHaveLength(4);
    expect(code).not.toMatch(/localStorage|sessionStorage|fetch\(|XMLHttpRequest|sendBeacon|innerHTML|insertAdjacentHTML|document\./);
  });
});
