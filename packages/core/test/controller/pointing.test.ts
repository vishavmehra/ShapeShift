// The pointing result in the profile, the "What changed" markers, notices, focus return and the shared-computer
// guard (flow.md S-02, S-50; privacy.md T-024). Fakes only: no DOM, no storage.
import { describe, expect, it, vi } from 'vitest';
import { PROFILE_POINTER_MS_MAX } from '../../src/config/thresholds';
import { createController } from '../../src/controller/controller';
import { localeOf, withLocale } from '../../src/controller/language';
import { fitTaps, pointingFor, withPointer } from '../../src/controller/pointing';
import type { ControlUi, Notice, OnboardResult, SettingsBridge, ShapedSite } from '../../src/controller/types';
import type { Backend, StoredProfile } from '../../src/profile/idb';
import { createProfileStore } from '../../src/profile/store';
import type { NeedsMap, PresetFamily, WhyReport } from '../../src/types';
import { noise, taps } from '../onboarding/taps';

const subtle = globalThis.crypto.subtle;

function backend(): Backend & { held: StoredProfile | null } {
  const b = {
    held: null as StoredProfile | null,
    read: async () => b.held,
    write: async (e: StoredProfile) => void (b.held = e),
    destroy: async () => void (b.held = null),
  };
  return b;
}

const FAST = { a: 120, b: 80 }; // a good pointer: the fit recovers it

function rig(answer: OnboardResult, opts: { kiosk?: boolean } = {}) {
  const store = createProfileStore({ backend: backend(), subtle });
  const shown: Array<{ mode: PresetFamily; needs: NeedsMap | undefined }> = [];
  const notices: Notice[] = [];
  const log: string[] = [];
  let bridge: SettingsBridge | null = null;
  const site: ShapedSite = {
    show: async (mode, needs) => void shown.push({ mode, needs }),
    hide: () => void log.push('hide'),
    focusHeading: () => void log.push('focus'),
  };
  const ui: ControlUi = {
    onboard: async () => answer,
    preferences: async (b) => {
      bridge = b;
      await act?.(b);
    },
    header: () => undefined,
    say: (n) => void notices.push(n),
  };
  let act: ((b: SettingsBridge) => Promise<void>) | null = null;
  const controller = createController({
    store,
    site,
    ui,
    explain: () => ({}) as unknown as WhyReport,
    now: () => new Date('2026-12-22T10:00:00Z'),
    ...(opts.kiosk === undefined ? {} : { kiosk: opts.kiosk }),
  });
  return {
    controller,
    store,
    shown,
    notices,
    log,
    bridge: () => bridge,
    /** What the panel does while it is open. */
    during(fn: (b: SettingsBridge) => Promise<void>) {
      act = fn;
    },
  };
}

const answer = (over: Partial<OnboardResult> = {}): OnboardResult => ({ preset: 'large-simple', locale: null, share: true, memory: false, pointer: null, ...over });

describe('the pointing result', () => {
  it('a good check is saved as a measured need and reaches the shaped page', async () => {
    const pointer = fitTaps(taps(FAST.a, FAST.b));
    expect(pointer).not.toBeNull();
    const r = rig(answer({ pointer }));
    await r.controller.open();
    expect(r.store.current()?.needs['motor.pointer']).toEqual({ value: pointer, src: 'measured' });
    expect(r.shown[0]?.needs?.['motor.pointer']?.src).toBe('measured');
  });

  it('a poor check keeps the standard sizes: nothing is guessed', () => {
    expect(fitTaps(noise())).toBeNull();
    expect(withPointer({}, null)).toEqual({});
  });

  it('a very slow pointer is kept at the most the profile can hold', () => {
    const slow = fitTaps(taps(3000, 900));
    if (slow !== null) {
      expect(slow.a).toBeLessThanOrEqual(PROFILE_POINTER_MS_MAX);
      expect(slow.b).toBeLessThanOrEqual(PROFILE_POINTER_MS_MAX);
    }
  });

  it('withPointer replaces an old measurement and leaves the other needs alone', () => {
    const first = withPointer({ 'text.scale': { value: 2, src: 'user' } } as NeedsMap, { a: 1, b: 2, errorRate: 0 });
    const second = withPointer(first, { a: 3, b: 4, errorRate: 0.1 });
    expect(second['motor.pointer']?.value).toEqual({ a: 3, b: 4, errorRate: 0.1 });
    expect(Object.keys(second).sort()).toEqual(['motor.pointer', 'text.scale']);
    expect(Object.keys(withPointer(second, null))).toEqual(['text.scale']);
  });

  it('says "standard" with no measurement and a size in cm with one', () => {
    expect(pointingFor('large-simple', {})).toEqual({ kind: 'standard' });
    const view = pointingFor('large-simple', withPointer({}, fitTaps(taps(FAST.a, FAST.b))));
    expect(view.kind).toBe('measured');
  });
});

describe('My settings changes while the page is showing', () => {
  it('setPointing saves a good fit, redraws, and marks "pointing"; focus returns to the h1 once the panel closes', async () => {
    const r = rig(answer());
    await r.controller.open();
    r.during(async (b) => {
      const view = await b.setPointing(taps(FAST.a, FAST.b));
      expect(view.changed).toBe('pointing');
      expect(view.pointing?.kind).toBe('measured');
      expect(r.log).not.toContain('focus'); // not while the panel is still open
    });
    await r.controller.preferences();
    expect(r.shown).toHaveLength(2);
    expect(r.shown[1]?.needs?.['motor.pointer']).toBeDefined();
    expect(r.log.at(-1)).toBe('focus');
  });

  it('a poor fit keeps the standard sizes and says so', async () => {
    const r = rig(answer());
    await r.controller.open();
    r.during(async (b) => {
      const view = await b.setPointing(noise());
      expect(view.pointing).toEqual({ kind: 'standard' });
    });
    await r.controller.preferences();
    expect(r.store.current()?.needs['motor.pointer']).toBeUndefined();
  });

  it('clearPointing takes a measurement out again', async () => {
    const r = rig(answer({ pointer: fitTaps(taps(FAST.a, FAST.b)) }));
    await r.controller.open();
    r.during(async (b) => {
      expect((await b.clearPointing()).pointing).toEqual({ kind: 'standard' });
    });
    await r.controller.preferences();
    expect(r.store.current()?.needs['motor.pointer']).toBeUndefined();
  });

  it('changing the look is marked "look" and redraws; sharing alone is marked "share" and does not', async () => {
    const r = rig(answer());
    await r.controller.open();
    r.during(async (b) => {
      expect((await b.setMode('one-step')).changed).toBe('look');
      const before = r.shown.length;
      expect((await b.setShare(false)).changed).toBe('share');
      expect(r.shown).toHaveLength(before);
    });
    await r.controller.preferences();
  });

  it('focus does not move when nothing about the look changed', async () => {
    const r = rig(answer());
    await r.controller.open();
    r.during(async (b) => void (await b.setShare(false)));
    await r.controller.preferences();
    expect(r.log).not.toContain('focus');
  });

  it('the screen reader preset has no pointing line', async () => {
    const r = rig(answer({ preset: 'screen-reader' }));
    await r.controller.open();
    r.during(async (b) => expect(b.view().pointing).toBeNull());
    await r.controller.preferences();
  });
});

describe('the language (NEW-15)', () => {
  it('a pick in onboarding is kept as the profile locale, from the visitor and not the browser, and reaches the shaped page', async () => {
    const r = rig(answer({ locale: 'hi-IN' }));
    await r.controller.open();
    expect(r.store.current()?.needs['language.read']).toEqual({ value: 'hi-IN', src: 'user' });
    expect(r.shown[0]?.needs?.['language.read']?.value).toBe('hi-IN');
  });

  it('no pick keeps no language: the site\'s own stands', async () => {
    const r = rig(answer());
    await r.controller.open();
    expect(r.store.current()?.needs['language.read']).toBeUndefined();
  });

  it('My settings changes the language: marked "language", the page redraws with the answers kept, and the view says which', async () => {
    const r = rig(answer());
    await r.controller.open();
    const before = r.shown.length;
    r.during(async (b) => {
      expect(b.view().locale).toBeNull();
      const view = await b.setLocale('hi-IN');
      expect(view.changed).toBe('language');
      expect(view.locale).toBe('hi-IN');
    });
    await r.controller.preferences();
    expect(r.shown).toHaveLength(before + 1);
    expect(r.shown.at(-1)?.needs?.['language.read']?.value).toBe('hi-IN');
    expect(r.log).toContain('focus');
  });

  it('a language change leaves the measured pointing alone', async () => {
    const pointer = fitTaps(taps(FAST.a, FAST.b));
    const r = rig(answer({ pointer }));
    await r.controller.open();
    r.during(async (b) => void (await b.setLocale('hi-IN')));
    await r.controller.preferences();
    expect(r.store.current()?.needs['motor.pointer']?.src).toBe('measured');
    expect(r.store.current()?.needs['language.read']?.value).toBe('hi-IN');
  });

  it('withLocale sets and takes out only the language', () => {
    const needs: NeedsMap = { 'literacy.level': { value: 'plain', src: 'user' } };
    expect(withLocale(needs, 'hi-IN')['literacy.level']).toEqual(needs['literacy.level']);
    expect(localeOf(withLocale(needs, 'hi-IN'))).toBe('hi-IN');
    expect(localeOf(withLocale(withLocale(needs, 'hi-IN'), null))).toBeNull();
  });
});

describe('notices the visitor hears', () => {
  it('returning, paused, resumed', async () => {
    const first = rig(answer());
    await first.controller.open();
    expect(first.notices).toEqual([]); // just chose: nothing to say
    first.controller.pause();
    first.controller.resume();
    await vi.waitFor(() => expect(first.notices).toEqual(['paused', 'resumed']));
  });

  it('fail open says so', async () => {
    const store = createProfileStore({ backend: backend(), subtle });
    const notices: Notice[] = [];
    const controller = createController({
      store,
      site: { show: () => Promise.reject(new Error('no')), hide: () => undefined },
      ui: { onboard: async () => answer(), preferences: async () => undefined, header: () => undefined, say: (n) => void notices.push(n) },
      explain: () => ({}) as unknown as WhyReport,
    });
    await controller.open();
    expect(notices).toContain('fail_open');
  });
});

describe('shared computer mode', () => {
  it('the view says so, and the memory switch does nothing there', async () => {
    const r = rig(answer({ memory: true }), { kiosk: true });
    await r.controller.open();
    r.during(async (b) => {
      expect(b.view().kiosk).toBe(true);
      const view = await b.setMemory(false);
      expect(view.memory).toBe(true); // still not kept on the device
    });
    await r.controller.preferences();
  });
});

describe('a browser that cannot store at all', () => {
  it('stays a fact about the browser, not a choice: the panel keeps saying so', async () => {
    const store = createProfileStore({}); // no backend, no WebCrypto
    let seen: SettingsBridge | null = null;
    const controller = createController({
      store,
      site: { show: async () => undefined, hide: () => undefined },
      ui: {
        onboard: async ({ store: where }) => {
          expect(where.reason).toBe('unavailable');
          return answer({ memory: true }); // the flow forces memory when the browser cannot store
        },
        preferences: async (b) => void (seen = b),
        header: () => undefined,
        say: () => undefined,
      },
      explain: () => ({}) as unknown as WhyReport,
    });
    await controller.open();
    await controller.preferences();
    expect(seen!.view()).toMatchObject({ unavailable: true, memory: false });
  });
});
