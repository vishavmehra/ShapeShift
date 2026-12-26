import { describe, expect, it, vi } from 'vitest';
import { createController } from '../../src/controller/controller';
import type { ControlUi, ControllerState, Notice, OnboardResult, SettingsBridge, ShapedSite } from '../../src/controller/types';
import { isKilled } from '../../src/controller/kill-switch';
import type { Backend, StoredProfile } from '../../src/profile/idb';
import { createProfileStore } from '../../src/profile/store';
import type { PresetFamily, WhyReport } from '../../src/types';

const subtle = globalThis.crypto.subtle;
const report = { source: 'flow' } as unknown as WhyReport;

function memoryBackend(): Backend & { held: StoredProfile | null } {
  const b = {
    held: null as StoredProfile | null,
    read: async () => b.held,
    write: async (e: StoredProfile) => void (b.held = e),
    destroy: async () => void (b.held = null),
  };
  return b;
}

function rig(opts: { answer?: OnboardResult | null; search?: string; showFails?: boolean; withShare?: boolean; backend?: Backend & { held: StoredProfile | null } } = {}) {
  const backend = opts.backend ?? memoryBackend();
  const store = createProfileStore({ backend, subtle });
  const log: string[] = [];
  const shown: PresetFamily[] = [];
  const notices: Notice[] = [];
  const headers: ControllerState[] = [];
  let bridge: SettingsBridge | null = null;
  const site: ShapedSite = {
    show: async (mode) => {
      if (opts.showFails === true) throw new Error('shell failed');
      shown.push(mode);
      log.push(`show:${mode}`);
    },
    hide: () => void log.push('hide'),
    ...(opts.withShare === true ? { share: (on: boolean) => void log.push(`share:${on}`) } : {}),
  };
  const ui: ControlUi = {
    onboard: async (): Promise<OnboardResult | null> => (opts.answer === undefined ? { preset: 'large-simple', locale: null, share: true, memory: false, pointer: null } : opts.answer),
    preferences: async (b) => void (bridge = b),
    header: (s) => void headers.push(s),
    say: (n) => void notices.push(n),
  };
  const wipe = vi.fn(() => void log.push('wipe'));
  const controller = createController({ store, site, ui, explain: () => report, wipe, now: () => new Date('2026-12-22T10:00:00Z'), ...(opts.search === undefined ? {} : { search: opts.search }) });
  return { controller, store, backend, log, shown, notices, headers, wipe, bridge: () => bridge, site };
}

describe('Controller', () => {
  it('open with nothing saved runs onboarding, saves, then shows the shaped page', async () => {
    const r = rig();
    await r.controller.init();
    expect(r.controller.state).toBe('none');
    await r.controller.open();
    expect(r.controller.state).toBe('active');
    expect(r.shown).toEqual(['large-simple']);
    expect(r.backend.held).not.toBeNull();
    expect(r.store.current()).toMatchObject({ v: 1, preset: 'large-simple', share: true, updated: '2026-12-22' });
    expect(r.notices).toEqual([]);
  });

  it('cancelling onboarding saves nothing and leaves the original page', async () => {
    const r = rig({ answer: null });
    await r.controller.open();
    expect(r.controller.state).toBe('none');
    expect(r.backend.held).toBeNull();
    expect(r.store.current()).toBeNull();
    expect(r.shown).toEqual([]);
  });

  it('init applies nothing: a saved profile only changes the header to "saved"', async () => {
    const first = rig();
    await first.controller.open();
    const again = rig({ backend: first.backend });
    expect(await again.controller.init()).toBe('saved');
    expect(again.shown).toEqual([]);
    await again.controller.open();
    expect(again.shown).toEqual(['large-simple']);
    expect(again.controller.state).toBe('active');
  });

  it('memory-only: nothing is written to the device and the visitor is told', async () => {
    const r = rig({ answer: { preset: 'one-step', locale: null, share: false, memory: true, pointer: null } });
    await r.controller.open();
    expect(r.backend.held).toBeNull();
    expect(r.notices).toEqual(['memory']);
    expect(r.store.current()).toMatchObject({ preset: 'one-step', share: false });
    expect(r.controller.state).toBe('active');
  });

  it('pause shows the original, resume brings the shaped page back, and neither touches the profile', async () => {
    const r = rig();
    await r.controller.open();
    r.controller.pause();
    expect(r.controller.state).toBe('paused');
    expect(r.log.at(-1)).toBe('hide');
    r.controller.resume();
    await vi.waitFor(() => expect(r.controller.state).toBe('active'));
    expect(r.shown).toEqual(['large-simple', 'large-simple']);
    r.controller.resume(); // already active: nothing
    r.controller.pause();
    r.controller.pause(); // already paused: nothing
    expect(r.log.filter((l) => l === 'hide')).toHaveLength(1 + 1);
  });

  it('a shell that fell back by itself is followed without a second sentence or a second hide', async () => {
    const r = rig();
    await r.controller.open();
    const hides = r.log.filter((l) => l === 'hide').length;
    const said = r.notices.length;
    r.controller.shellStopped();
    expect(r.controller.state).toBe('paused');
    expect(r.headers.at(-1)).toBe('paused'); // the strip offers the way back
    expect(r.notices).toHaveLength(said); // the shell's own message stands alone
    expect(r.log.filter((l) => l === 'hide')).toHaveLength(hides);
    r.controller.shellStopped(); // already paused: nothing
    expect(r.controller.state).toBe('paused');
    const fresh = rig();
    await fresh.controller.init();
    fresh.controller.shellStopped(); // not showing: nothing
    expect(fresh.controller.state).toBe('none');
  });

  it('fails open: a shell that cannot start leaves the original page and a way back', async () => {
    const r = rig({ showFails: true });
    await r.controller.open();
    expect(r.controller.state).toBe('paused');
    expect(r.log).toContain('hide');
  });

  it('forget hides first, deletes the profile, runs the wipe, and says so', async () => {
    const r = rig();
    await r.controller.open();
    await r.controller.forget();
    expect(r.log.slice(-2)).toEqual(['hide', 'wipe']);
    expect(r.backend.held).toBeNull();
    expect(r.store.current()).toBeNull();
    expect(r.controller.state).toBe('none');
    expect(r.notices).toEqual(['forgot']);
    await r.controller.init();
    expect(r.controller.state).toBe('none');
  });

  it('forget says "partial" when the browser could not confirm the delete', async () => {
    const backend = memoryBackend();
    backend.destroy = () => Promise.reject(new Error('blocked'));
    const r = rig({ backend });
    await r.controller.open();
    expect(await r.controller.forgetAll()).toBe(false);
    expect(r.notices).toEqual(['forgot_partial']);
    expect(r.wipe).toHaveBeenCalledOnce();
  });

  it('explain passes the report through', () => {
    expect(rig().controller.explain()).toBe(report);
  });

  it('a second open while the first is running does not start a second onboarding', async () => {
    const r = rig();
    await Promise.all([r.controller.open(), r.controller.open()]);
    expect(r.shown).toHaveLength(1);
  });

  it('the settings bridge changes the look, saves it, and redraws only when the family changed', async () => {
    const r = rig();
    await r.controller.open();
    await r.controller.preferences();
    const b = r.bridge()!;
    expect(b.view()).toMatchObject({ family: 'large-simple', share: true, memory: false, unavailable: false, updated: '2026-12-22' });
    const view = await b.setMode('one-step');
    expect(view.family).toBe('one-step');
    expect(r.shown.at(-1)).toBe('one-step');
    await b.setShare(false);
    expect(r.store.current()?.share).toBe(false);
    expect(r.shown).toHaveLength(2);
  });

  it('a page that tells other sites the look is given the share setting before the look, and again when it is toggled while the look is on', async () => {
    const r = rig({ withShare: true, answer: { preset: 'large-simple', locale: null, share: false, memory: false, pointer: null } });
    await r.controller.open();
    expect(r.log).toEqual(['share:false', 'show:large-simple']); // never drawn while an older 'send my look' choice stands
    await r.controller.preferences();
    await r.bridge()!.setShare(true);
    expect(r.log.slice(2)).toEqual(['share:true']); // no look changed, so nothing was drawn again
    expect(r.shown).toHaveLength(1);
  });

  it('the share setting is not pushed while the original page is showing, and a page without the hook is left alone', async () => {
    const r = rig({ withShare: true });
    await r.controller.open();
    r.controller.pause();
    await r.controller.preferences();
    await r.bridge()!.setShare(false);
    expect(r.log).not.toContain('share:false'); // 'Back to my version' sends it, before the look
    const plain = rig();
    await plain.controller.open();
    await plain.controller.preferences();
    await expect(plain.bridge()!.setShare(false)).resolves.toMatchObject({ share: false });
  });

  it('the bridge can switch to memory-only, which deletes the device copy', async () => {
    const r = rig();
    await r.controller.open();
    await r.controller.preferences();
    expect(r.backend.held).not.toBeNull();
    const view = await r.bridge()!.setMemory(true);
    expect(view.memory).toBe(true);
    expect(r.backend.held).toBeNull();
  });

  it('the bridge forget deletes everything', async () => {
    const r = rig();
    await r.controller.open();
    await r.controller.preferences();
    expect(await r.bridge()!.forget()).toBe(true);
    expect(r.backend.held).toBeNull();
    expect(r.controller.state).toBe('none');
  });

  it('preferences does nothing when there is nothing saved', async () => {
    const r = rig();
    await r.controller.preferences();
    expect(r.bridge()).toBeNull();
  });

  it('tells listeners about each change and lets them stop', async () => {
    const r = rig();
    const seen: ControllerState[] = [];
    const off = r.controller.onState((s) => void seen.push(s));
    await r.controller.open();
    r.controller.pause();
    off();
    r.controller.resume();
    expect(seen).toEqual(['active', 'paused']);
  });
});

describe('kill switch ?shapeshift=off', () => {
  it('reads only the exact parameter', () => {
    expect(isKilled('?shapeshift=off')).toBe(true);
    expect(isKilled('?a=1&shapeshift=OFF')).toBe(true);
    expect(isKilled('?shapeshift=on')).toBe(false);
    expect(isKilled('?shapeshift')).toBe(false);
    expect(isKilled('?x=shapeshift=off')).toBe(false);
    expect(isKilled('')).toBe(false);
  });

  it('makes every method inert: nothing read, written, shown or wiped', async () => {
    const backend = memoryBackend();
    const read = vi.spyOn(backend, 'read');
    const write = vi.spyOn(backend, 'write');
    const destroy = vi.spyOn(backend, 'destroy');
    const r = rig({ search: '?shapeshift=off', backend });
    expect(r.controller.state).toBe('off');
    expect(await r.controller.init()).toBe('off');
    await r.controller.open();
    r.controller.pause();
    r.controller.resume();
    await r.controller.preferences();
    await r.controller.forget();
    expect(r.controller.state).toBe('off');
    expect(r.log).toEqual([]);
    expect(r.headers).toEqual([]);
    expect(r.notices).toEqual([]);
    expect(r.wipe).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
  });
});
