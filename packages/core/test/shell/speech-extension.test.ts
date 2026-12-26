// Speech on the shell's extension hooks (shell/speech-extension.ts): off until asked, reads the screen the visitor
// sees (its own words, in order), never in lean, stops for a dialog and for a new screen, repeats on request.
import { describe, expect, it } from 'vitest';
import type { BootContext, ScreenShown } from '../../src/shell/extensions';
import { speechExtension, speechOf } from '../../src/shell/speech-extension';
import type { ScreenPlan } from '../../src/types';
import { FakeSynth } from '../output/fake-synth';

/** The least a root needs for the block buttons: events and a query that finds none. */
const root = { ownerDocument: { defaultView: null }, addEventListener: () => undefined, removeEventListener: () => undefined, querySelectorAll: () => [] } as unknown as HTMLElement;
const plan = { step: 'dates', nodes: [{ c: 'ss-heading', level: 1, text: 'step.dates.title' }, { c: 'ss-text-block', text: 'step.dates.help' }] } as unknown as ScreenPlan;
const shown = (mode: ScreenShown['mode'] = 'large-simple'): ScreenShown => ({ step: 'dates', mode, locale: 'en-IN', root, plan, source: { lines: (ref) => [`words of ${String(ref)}`] } });
const ctx = (mode: BootContext['mode'] = 'large-simple'): BootContext => ({ surface: {} as never, store: {} as never, bus: {} as never, mode, locale: 'en-IN', root, site: {} as never, turn: {} as never, copyFor: (() => undefined) as never });
const toggle = () => ({ control: null, remove: () => undefined }) as unknown as HTMLElement & { control: null };

function boot(options: { on?: boolean; mode?: BootContext['mode'] } = {}) {
  const synth = new FakeSynth();
  const ext = speechExtension({ synth, makeToggle: toggle, ...(options.on === undefined ? {} : { on: options.on }) });
  const stop = ext.onBoot?.(ctx(options.mode));
  return { synth, ext, stop: typeof stop === 'function' ? stop : () => undefined, spoken: () => synth.calls.map((c) => c.text) };
}

describe('speech on the shell hooks', () => {
  it('is off until asked: a screen is shown and nothing is spoken; the footer holds the toggle with the controller', () => {
    const { ext, spoken, stop } = boot();
    ext.onScreen?.(shown());
    expect(spoken()).toEqual([]);
    const [control] = ext.footerControls?.() ?? [];
    expect((control as unknown as { control: unknown }).control).toBe(speechOf());
    stop();
    expect(speechOf()).toBeNull();
  });

  it('after the visitor turns it on, each screen is read: the words the screen shows, in order', () => {
    const { ext, spoken, synth, stop } = boot();
    speechOf()?.enable();
    ext.onScreen?.(shown());
    expect(spoken()).toEqual(['words of step.dates.title', 'words of step.dates.help']);
    ext.onScreenStart?.();
    expect(synth.cancels).toBeGreaterThan(0); // the old screen stops as the next one is built
    stop();
  });

  it('never in lean: even after enable, nothing is spoken, and the opt-in does not survive a visit to lean', () => {
    const { ext, spoken, stop } = boot();
    speechOf()?.enable();
    ext.onScreen?.(shown('lean'));
    expect(spoken()).toEqual([]);
    ext.onScreen?.(shown('large-simple'));
    expect(spoken()).toEqual([]); // coming back needs a fresh opt-in
    stop();
  });

  it('a preset whose speech is on turns it on once, after the first screen, and reads that screen; never in lean', () => {
    const on = boot({ on: true });
    on.ext.onScreen?.(shown());
    expect(on.spoken()).toEqual(['words of step.dates.title', 'words of step.dates.help']);
    on.stop();
    const lean = boot({ on: true, mode: 'lean' });
    lean.ext.onScreen?.(shown('lean'));
    expect(lean.spoken()).toEqual([]);
    lean.stop();
  });

  it('a dialog opening stops it; the repeat intent reads the screen again', () => {
    const { ext, spoken, synth, stop } = boot();
    speechOf()?.enable();
    ext.onScreen?.(shown());
    const cancelsBefore = synth.cancels;
    ext.onDialog?.();
    expect(synth.cancels).toBe(cancelsBefore + 1);
    ext.onIntent?.({ kind: 'repeat' });
    expect(spoken().length).toBe(4); // read, stopped, read again
    ext.onIntent?.({ kind: 'help' });
    expect(spoken().length).toBe(4); // help is not ours
    stop();
  });
});
