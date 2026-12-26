// startSite is bootSite plus the catalog elements. The elements need a DOM, so the registration is
// replaced here; that it really defines them is proven by the catalog tests and the bundle e2e.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_MIN_GAP_MS } from '../../src/config/thresholds';
import { wantsIntents } from '../../src/shell/extensions';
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
// The voice and head buttons are elements too: not defined here either (no customElements in node).
vi.mock('../../src/input/controls/ss-voice-control', () => ({ defineSsVoiceControl: () => undefined }));
vi.mock('../../src/input/controls/ss-head-control', () => ({ defineSsHeadControl: () => undefined }));

// The built-in extensions (perf marks, the test-session banner, the Concierge) have their own tests; here only that start registers them and stop removes them.
const builtIn = vi.hoisted(() => ({ boots: { perf: 0, banner: 0, concierge: 0 }, glossary: [] as unknown[] }));
vi.mock('../../src/shell/ext/perf', () => ({ perfExtension: { onBoot: () => void (builtIn.boots.perf += 1) } }));
vi.mock('../../src/shell/ext/session-banner', () => ({ sessionBannerExtension: { onBoot: () => void (builtIn.boots.banner += 1) } }));
vi.mock('../../src/shell/ext/concierge', () => ({
  conciergeExtension: { onIntent: () => undefined, onBoot: (ctx: { glossary?: unknown }) => void ((builtIn.boots.concierge += 1), builtIn.glossary.push(ctx.glossary)) },
}));

/** What startSite needs of the render root: listeners for the keyboard adapter, and its document for the tab coming back (the hold warning, S-54). */
function fakeRoot() {
  const listeners = new Map<string, number>();
  const on = {
    addEventListener: (type: string) => void listeners.set(type, (listeners.get(type) ?? 0) + 1),
    removeEventListener: (type: string) => void listeners.set(type, (listeners.get(type) ?? 0) - 1),
  };
  const root = { ...on, ownerDocument: { ...on, visibilityState: 'visible' } };
  return { root: root as unknown as HTMLElement, listeners };
}

beforeEach(() => {
  registered.calls.length = 0;
  builtIn.boots = { perf: 0, banner: 0, concierge: 0 };
  builtIn.glossary.length = 0;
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
    expect(listeners.get('visibilitychange')).toBe(1); // and the hold watch looks again when the tab returns
    expect(registered.calls).toEqual([{ gap: ANNOUNCE_MIN_GAP_MS, confirmHandler: own }]); // the runtime was still untouched
    expect(engine.onActionConfirm).not.toBe(own);
    if (result.ok) result.stop();
    expect([...listeners.values()].every((n) => n === 0)).toBe(true); // and stop() takes it off again
    expect(listeners.size).toBeGreaterThan(0);
  });

  it('registers the built-in extensions once per start, hands the Concierge the glossary, and takes them off on stop', () => {
    const boot = (): ReturnType<typeof startSite> => {
      const engine = new FakeEngine();
      registered.engine = engine;
      registerHotel(engine);
      return startSite({ engine: asEngine(engine), trace: new FakeTrace() }, { ...siteOptions(new FakeSurface(), new FakeHost()), root: fakeRoot().root });
    };
    const first = boot();
    expect(builtIn.boots).toEqual({ perf: 1, banner: 1, concierge: 1 });
    expect(builtIn.glossary[0]).toBe(siteOptions(new FakeSurface(), new FakeHost()).glossary);
    expect(wantsIntents()).toBe(true); // the Concierge listens for a spoken question while the site runs
    if (first.ok) first.stop();
    expect(wantsIntents()).toBe(false); // and stop() takes it (and the others) off the registry
    const second = boot();
    expect(builtIn.boots).toEqual({ perf: 2, banner: 2, concierge: 2 });
    if (second.ok) second.stop();
  });

  it('a failed boot registers none of them for the next start', () => {
    const engine = new FakeEngine();
    registered.engine = engine;
    registerHotel(engine);
    const bad = startSite({ engine: asEngine(engine), trace: new FakeTrace() }, { ...siteOptions(new FakeSurface(), new FakeHost(), { flows: {} }), root: fakeRoot().root });
    expect(bad.ok).toBe(false);
    const good = new FakeEngine();
    registerHotel(good);
    expect(wantsIntents()).toBe(false); // the failed start left nothing in the registry
    startSite({ engine: asEngine(good), trace: new FakeTrace() }, { ...siteOptions(new FakeSurface(), new FakeHost()), root: fakeRoot().root });
    expect(builtIn.boots).toEqual({ perf: 1, banner: 1, concierge: 1 });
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
