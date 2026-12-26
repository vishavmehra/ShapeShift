// The Controller (api-contracts §9): open, pause, resume, forget, explain, plus init and the settings
// panel's bridge. Pure orchestration over the seams in ./types: no DOM, no storage, no runtime object.
//
// What it guarantees (privacy.md §7, flow.md S-01, S-51, S-52, P-09):
//  - nothing is saved until the visitor presses "Use these settings"; cancelling leaves nothing behind;
//  - Show original is always one call away (`pause`), and `resume` brings the shaped page back;
//  - Forget me deletes the key, the data, the vault, the caches and session state, then shows the original;
//  - with the kill switch on, every method is inert and nothing is read or written.
// The profile and its values never leave this module's callers: the only thing that may leave the device
// is the preset family tag, built elsewhere (steward/tag.ts).
import { familyOf, hasPointing, presetFor } from '../profile/family';
import { isoDay } from '../profile/codec';
import type { NeedsMap, NeedsProfile, PointerAbility, PresetFamily, PresetId, WhyReport } from '../types';
import { isKilled } from './kill-switch';
import { localeOf, withLocale } from './language';
import { fitTaps, pointingFor, withPointer } from './pointing';
import type { ControllerDeps, ControllerState, SettingChange, SettingsView, ShapeShiftController } from './types';

export function createController(deps: ControllerDeps): ShapeShiftController {
  const { store, site, ui } = deps;
  const now = deps.now ?? ((): Date => new Date());
  const killed = isKilled(deps.search ?? '');
  const listeners = new Set<(state: ControllerState) => void>();
  let state: ControllerState = killed ? 'off' : 'none';
  let busy = false;
  /** The panel changed what the page looks like, so its h1 takes focus again when the panel closes (flow.md S-50). */
  let restyled = false;

  const set = (next: ControllerState): void => {
    if (next === state) return;
    state = next;
    ui.header(next);
    for (const listener of [...listeners]) listener(next);
  };

  const build = (preset: PresetId, share: boolean, base: NeedsProfile | null, needs?: NeedsMap): NeedsProfile => ({
    v: 1,
    needs: needs ?? base?.needs ?? {},
    preset,
    share,
    updated: isoDay(now()),
  });

  /** Shows the shaped page in the profile's mode. A page that cannot be shown leaves the original and a way back (and says so). */
  async function apply(profile: NeedsProfile): Promise<boolean> {
    try {
      site.share?.(profile.share ?? true); // first: the look must never be drawn while an older "send my look" choice still stands
      await site.show(familyOf(profile.preset), profile.needs);
      set('active');
      return true;
    } catch {
      site.hide();
      set('paused');
      ui.say('fail_open');
      return false;
    }
  }

  function view(changed: SettingChange = ''): SettingsView {
    const profile = store.current();
    const where = store.state();
    const preset = profile?.preset ?? presetFor(familyOf(undefined));
    return {
      family: familyOf(profile?.preset),
      preset,
      locale: localeOf(profile?.needs ?? {}),
      share: profile?.share ?? true,
      memory: where.reason === 'chosen',
      unavailable: where.reason === 'unavailable',
      kiosk: deps.kiosk === true,
      updated: profile?.updated ?? '',
      why: deps.layoutWhy?.() ?? null,
      pointing: hasPointing(preset) ? pointingFor(preset, profile?.needs ?? {}) : null,
      changed,
    };
  }

  /** Saves a changed profile and, if the shaped page is showing, redraws it (same step, answers kept) when its look changed. */
  async function change(update: (p: NeedsProfile) => NeedsProfile, what: SettingChange): Promise<SettingsView> {
    const current = store.current();
    if (current !== null) {
      const next = update(current);
      await store.save(next);
      if (what === 'share' && state === 'active') site.share?.(next.share ?? true); // a toggle changes no look, so `apply` is not run for it
      const looks = familyOf(next.preset) !== familyOf(current.preset) || JSON.stringify(next.needs) !== JSON.stringify(current.needs);
      if (state === 'active' && looks && (await apply(next))) restyled = true;
    }
    return view(what);
  }

  /** Keeps a pointing result (or takes it out) in the saved profile. */
  const pointer = (ability: PointerAbility | null) => (p: NeedsProfile): NeedsProfile =>
    build(p.preset ?? presetFor('lean'), p.share ?? true, p, withPointer(p.needs, ability));

  async function onboard(): Promise<void> {
    const result = await ui.onboard({ store: store.state(), kiosk: deps.kiosk === true });
    if (result === null) return; // cancelled: nothing was saved, the original page stays
    // Before the first write, so a shared computer never gets a copy. Not when the browser cannot store at all: that is a fact
    // about the browser, not the visitor's choice, and the settings panel must keep saying so.
    if (store.state().reason !== 'unavailable') await store.setMemoryOnly(result.memory);
    const profile = build(result.preset, result.share, null, withLocale(withPointer({}, result.pointer), result.locale));
    const saved = await store.save(profile);
    if (!saved.ok) return;
    if (!(await apply(profile))) return;
    if (!saved.persisted) ui.say('memory');
  }

  async function forgetAll(): Promise<boolean> {
    if (killed) return true;
    site.hide(); // personal screens go first
    const complete = await store.forget();
    deps.wipe?.();
    set('none');
    ui.say(complete ? 'forgot' : 'forgot_partial');
    return complete;
  }

  const controller: ShapeShiftController = {
    get state() {
      return state;
    },
    async init() {
      if (killed) return state;
      const loaded = await store.load();
      set(loaded.kind === 'profile' ? 'saved' : 'none');
      ui.header(state);
      return state;
    },
    async open() {
      if (killed || busy) return;
      busy = true;
      try {
        const profile = store.current();
        if (profile === null) await onboard();
        else if (await apply(profile)) ui.say('returning', familyOf(profile.preset));
      } finally {
        busy = false;
      }
    },
    pause() {
      if (state !== 'active') return;
      site.hide();
      set('paused');
      ui.say('paused');
    },
    shellStopped() {
      if (state !== 'active') return;
      set('paused'); // the page is back already (no hide), and the shell has said so: the strip says nothing of its own
    },
    resume() {
      const profile = store.current();
      if (state !== 'paused' || profile === null) return;
      void apply(profile).then((shown) => {
        if (shown) ui.say('resumed');
      });
    },
    async forget() {
      await forgetAll();
    },
    forgetAll,
    explain(): WhyReport {
      return deps.explain();
    },
    async preferences() {
      if (killed || store.current() === null) return;
      restyled = false;
      await ui.preferences({
        view: () => view(),
        setMode: (family: PresetFamily) => change((p) => build(presetFor(family, p.preset), p.share ?? true, p), 'look'),
        setLocale: (locale) => change((p) => build(p.preset ?? presetFor('lean'), p.share ?? true, p, withLocale(p.needs, locale)), 'language'),
        setShare: (on) => change((p) => build(p.preset ?? presetFor('lean'), on, p), 'share'),
        async setMemory(on) {
          if (deps.kiosk !== true) await store.setMemoryOnly(on);
          return view('store');
        },
        setPointing: (samples) => change(pointer(fitTaps(samples)), 'pointing'),
        clearPointing: () => change(pointer(null), 'pointing'),
        forget: async () => {
          restyled = false;
          return forgetAll();
        },
      });
      if (restyled && state === 'active') site.focusHeading?.();
    },
    onState(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return controller;
}
