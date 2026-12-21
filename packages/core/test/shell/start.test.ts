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

beforeEach(() => {
  registered.calls.length = 0;
});

describe('startSite', () => {
  it('defines the catalog elements first, with the threshold, then boots', () => {
    const engine = new FakeEngine();
    registered.engine = engine;
    registerHotel(engine);
    const own = engine.onActionConfirm;
    const result = startSite({ engine: asEngine(engine), trace: new FakeTrace() }, siteOptions(new FakeSurface(), new FakeHost()));
    expect(result.ok).toBe(true);
    expect(registered.calls).toEqual([{ gap: ANNOUNCE_MIN_GAP_MS, confirmHandler: own }]); // the runtime was still untouched
    expect(engine.onActionConfirm).not.toBe(own);
    if (result.ok) result.stop();
  });

  it('a site that fails to boot still leaves the page as it was', () => {
    const engine = new FakeEngine();
    registered.engine = engine;
    registerHotel(engine);
    const own = engine.onActionConfirm;
    const result = startSite({ engine: asEngine(engine), trace: new FakeTrace() }, siteOptions(new FakeSurface(), new FakeHost(), { flows: {} }));
    expect(result.ok).toBe(false);
    expect(engine.onActionConfirm).toBe(own);
  });
});
