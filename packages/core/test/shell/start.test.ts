// startSite is bootSite plus the catalog elements. The elements need a DOM, so the registration is
// replaced here; that it really defines them is proven by the catalog tests and the bundle e2e.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_MIN_GAP_MS } from '../../src/config/thresholds';
import { startSite } from '../../src/shell/start';
import { FakeHost } from '../ports/fake-dialog';
import { FakeEngine, FakeTrace, asEngine } from '../ports/fake-engine';
import { FakeSurface, registerHotel, siteOptions } from './fake-site';

const registered = vi.hoisted(() => ({ calls: [] as { gap: number; confirmHandler: unknown }[], engine: null as FakeEngine | null }));
vi.mock('../../src/catalog/register', () => ({
  registerCatalog: (o: { announceMinGapMs: number }) => {
    registered.calls.push({ gap: o.announceMinGapMs, confirmHandler: registered.engine?.onActionConfirm });
  },
}));

/** What startSite needs of the render root: listeners for the keyboard adapter. */
function fakeRoot() {
  const listeners = new Map<string, number>();
  const root = {
    addEventListener: (type: string) => void listeners.set(type, (listeners.get(type) ?? 0) + 1),
    removeEventListener: (type: string) => void listeners.set(type, (listeners.get(type) ?? 0) - 1),
  };
  return { root: root as unknown as HTMLElement, listeners };
}

beforeEach(() => {
  registered.calls.length = 0;
});

describe('startSite', () => {
  it('defines the catalog elements first, with the threshold, then boots', () => {
    const engine = new FakeEngine();
    registered.engine = engine;
    registerHotel(engine);
    const own = engine.onActionConfirm;
    const { root, listeners } = fakeRoot();
    const result = startSite({ engine: asEngine(engine), trace: new FakeTrace() }, { ...siteOptions(new FakeSurface(), new FakeHost()), root });
    expect(result.ok).toBe(true);
    expect([...listeners.values()].every((n) => n === 1)).toBe(true); // the keyboard adapter is on the root
    expect(registered.calls).toEqual([{ gap: ANNOUNCE_MIN_GAP_MS, confirmHandler: own }]); // the runtime was still untouched
    expect(engine.onActionConfirm).not.toBe(own);
    if (result.ok) result.stop();
    expect([...listeners.values()].every((n) => n === 0)).toBe(true); // and stop() takes it off again
    expect(listeners.size).toBeGreaterThan(0);
  });

  it('a site that fails to boot still leaves the page as it was', () => {
    const engine = new FakeEngine();
    registered.engine = engine;
    registerHotel(engine);
    const own = engine.onActionConfirm;
    const result = startSite({ engine: asEngine(engine), trace: new FakeTrace() }, { ...siteOptions(new FakeSurface(), new FakeHost(), { flows: {} }), root: fakeRoot().root });
    expect(result.ok).toBe(false);
    expect(engine.onActionConfirm).toBe(own);
  });
});
