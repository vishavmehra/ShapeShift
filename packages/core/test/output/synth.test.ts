// The thin layer over the browser's own API, run against a fake `speechSynthesis` and `SpeechSynthesisUtterance`.
// What the real engines do with them is for the browser run in tests/speech (and `VERIFY IN BROWSER` where it is not).
import { describe, expect, it } from 'vitest';
import { browserSynth } from '../../src/output/synth';
import { HI_IN } from './fake-synth';

class FakeUtterance {
  voice: unknown = null;
  lang = '';
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

function scope(extra: { voices?: unknown[] } = {}) {
  const spoken: FakeUtterance[] = [];
  const listeners = new Set<() => void>();
  let cancels = 0;
  const speechSynthesis = {
    speak: (u: FakeUtterance) => void spoken.push(u),
    cancel: () => void (cancels += 1),
    getVoices: () => extra.voices ?? [HI_IN],
    addEventListener: (_type: string, l: () => void) => void listeners.add(l),
    removeEventListener: (_type: string, l: () => void) => void listeners.delete(l),
  };
  return { scope: { speechSynthesis, SpeechSynthesisUtterance: FakeUtterance }, spoken, listeners, cancels: () => cancels };
}

describe('browserSynth', () => {
  it('is null where the browser has no speech synthesis, or no utterance constructor', () => {
    expect(browserSynth({})).toBeNull();
    expect(browserSynth({ speechSynthesis: {} })).toBeNull();
    expect(browserSynth({ SpeechSynthesisUtterance: FakeUtterance })).toBeNull();
    expect(browserSynth({ speechSynthesis: null, SpeechSynthesisUtterance: FakeUtterance })).toBeNull();
  });

  it('speaks one utterance with the chosen voice, its language and the rate', () => {
    const w = scope();
    const synth = browserSynth(w.scope);
    synth?.speak('Namaste', { voice: HI_IN, rate: 0.9, onEnd: () => undefined, onError: () => undefined });
    expect(w.spoken).toHaveLength(1);
    expect(w.spoken[0]).toMatchObject({ text: 'Namaste', voice: HI_IN, lang: 'hi-IN', rate: 0.9 });
  });

  it('forwards end and error to the callbacks', () => {
    const w = scope();
    const log: string[] = [];
    const synth = browserSynth(w.scope);
    synth?.speak('a', { voice: HI_IN, rate: 1, onEnd: () => log.push('end'), onError: () => log.push('error') });
    synth?.speak('b', { voice: HI_IN, rate: 1, onEnd: () => log.push('end'), onError: () => log.push('error') });
    w.spoken[0]?.onend?.();
    w.spoken[1]?.onerror?.();
    expect(log).toEqual(['end', 'error']);
  });

  it('passes cancel through, lists the voices as a copy, and adds and removes the voiceschanged listener', () => {
    const list = [HI_IN];
    const w = scope({ voices: list });
    const synth = browserSynth(w.scope);
    synth?.cancel();
    expect(w.cancels()).toBe(1);
    const got = synth?.voices();
    expect(got).toEqual([HI_IN]);
    expect(got).not.toBe(list);
    const off = synth?.onVoicesChanged(() => undefined);
    expect(w.listeners.size).toBe(1);
    off?.();
    expect(w.listeners.size).toBe(0);
  });
});
