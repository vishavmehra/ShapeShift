// Speech output: off by default, never in lean, a new screen cancels, a stop that always works, device-local voices only.
import { describe, expect, it } from 'vitest';
import { SPEECH_RATE } from '../../src/config/thresholds';
import type { SpeakControl } from '../../src/catalog/ss-speak-toggle';
import { createSpeech, type SpeechOptions } from '../../src/output/speech';
import { EN_IN, FakeSynth, HI_IN, voice } from './fake-synth';

const make = (synth: FakeSynth | null = new FakeSynth(), extra: Partial<SpeechOptions> = {}) =>
  createSpeech({ synth, locale: 'en-IN', family: 'large-simple', ...extra });
const spoken = (synth: FakeSynth): string[] => synth.calls.map((c) => c.text);

describe('off by default', () => {
  it('a new controller is off, can speak, and has said nothing', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    expect(speech.state).toEqual({ enabled: false, available: true, voice: true, speaking: false });
    expect(synth.calls).toEqual([]);
  });

  it('a screen is not read until the visitor turns speech on', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.speakScreen(['Your stay', 'Total 4,500 rupees']);
    speech.repeat();
    expect(synth.calls).toEqual([]);
    expect(synth.cancels).toBe(0); // and the page's own speech was left alone
  });

  it('turning it on reads the screen already shown, in order, with the local voice at the configured rate', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.speakScreen(['Your stay', 'Total 4,500 rupees']);
    speech.enable();
    expect(spoken(synth)).toEqual(['Your stay', 'Total 4,500 rupees']);
    expect(synth.calls.every((c) => c.options.voice === EN_IN && c.options.rate === SPEECH_RATE)).toBe(true);
    expect(speech.state).toMatchObject({ enabled: true, speaking: true });
  });

  it('turning it on with no screen yet says nothing, and the next screen is read', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    expect(synth.calls).toEqual([]);
    speech.speakScreen(['Choose a room']);
    expect(spoken(synth)).toEqual(['Choose a room']);
  });

  it('turning it off stops at once and keeps it off for the next screen', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    speech.disable();
    expect(synth.queue).toEqual([]);
    expect(speech.state).toMatchObject({ enabled: false, speaking: false });
    speech.speakScreen(['Three']);
    expect(spoken(synth)).toEqual(['One', 'Two']);
  });

  it('honours a rate given in the options', () => {
    const synth = new FakeSynth();
    const speech = make(synth, { rate: 0.8 });
    speech.enable();
    speech.speakScreen(['Hello']);
    expect(synth.calls[0]?.options.rate).toBe(0.8);
  });
});

describe('never in lean semantic mode', () => {
  it('lean: nothing is spoken, the control is unavailable, and turning on is refused', () => {
    const synth = new FakeSynth();
    const speech = make(synth, { family: 'lean' });
    expect(speech.state.available).toBe(false);
    speech.enable();
    speech.speakScreen(['Your stay']);
    speech.repeat();
    expect(speech.state).toMatchObject({ enabled: false, available: false, speaking: false });
    expect(synth.calls).toEqual([]);
  });

  it('going to lean while reading stops it, turns it off and forgets the screen', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    speech.setFamily('lean');
    expect(synth.queue).toEqual([]);
    expect(speech.state).toMatchObject({ enabled: false, available: false, speaking: false });
    speech.speakScreen(['Three']);
    expect(spoken(synth)).toEqual(['One', 'Two']);
  });

  it('coming back from lean is still off: speech needs a fresh opt-in, and the old screen is not replayed', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One']);
    speech.setFamily('lean');
    speech.setFamily('one-step');
    expect(speech.state).toMatchObject({ enabled: false, available: true });
    speech.enable();
    expect(spoken(synth)).toEqual(['One']); // nothing new
    speech.speakScreen(['Two']);
    expect(spoken(synth)).toEqual(['One', 'Two']);
  });

  it('a mode change between the two non-lean modes keeps speech as the visitor left it', () => {
    const speech = make();
    speech.enable();
    speech.setFamily('one-step');
    expect(speech.state.enabled).toBe(true);
  });
});

describe('a new screen cancels, stop always works', () => {
  it('speakScreen replaces what was playing, and the old run\'s late events change nothing', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['A1', 'A2']);
    const old = synth.calls.map((c) => c.options);
    speech.speakScreen(['B1']);
    expect(synth.queue.map((c) => c.text)).toEqual(['B1']);
    old[0]?.onEnd();
    old[1]?.onError();
    expect(speech.state.speaking).toBe(true); // still B1
    synth.end();
    expect(speech.state.speaking).toBe(false);
  });

  it('screenChanged stops now and forgets the old text, so Repeat cannot read the wrong screen', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['Old screen']);
    speech.screenChanged();
    expect(synth.queue).toEqual([]);
    expect(speech.state.speaking).toBe(false);
    speech.repeat();
    expect(spoken(synth)).toEqual(['Old screen']);
  });

  it('stop cuts it off and keeps the screen, so Repeat reads it again', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    speech.stop();
    expect(synth.queue).toEqual([]);
    expect(speech.state).toMatchObject({ enabled: true, speaking: false });
    speech.repeat();
    expect(spoken(synth)).toEqual(['One', 'Two', 'One', 'Two']);
  });

  it('speaking ends when the last utterance ends, not the first', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    synth.end();
    expect(speech.state.speaking).toBe(true);
    synth.end();
    expect(speech.state.speaking).toBe(false);
  });

  it('a browser that reports both end and error for one utterance does not end the run early', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    const first = synth.calls[0]?.options;
    first?.onEnd();
    first?.onError();
    expect(speech.state.speaking).toBe(true);
  });

  it('a failed utterance does not leave it stuck on', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One']);
    synth.fail();
    expect(speech.state.speaking).toBe(false);
  });

  it('cancels the browser only when it was speaking, so the page\'s own speech is never cut', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.stop();
    speech.screenChanged();
    speech.disable();
    speech.setLocale('hi-IN');
    expect(synth.cancels).toBe(0);
    speech.enable();
    speech.speakScreen(['x']);
    speech.stop();
    expect(synth.cancels).toBe(1);
  });

  it('blank texts are skipped; all blank says nothing', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['  ', 'Real', '']);
    expect(spoken(synth)).toEqual(['Real']);
    speech.speakScreen(['', ' ']);
    expect(speech.state.speaking).toBe(false);
  });
});

describe('voices: on this device, for this language, or nothing', () => {
  it('a Hindi page uses the Hindi voice; changing language cancels and re-picks', () => {
    const synth = new FakeSynth();
    const speech = make(synth, { locale: 'hi-IN' });
    speech.enable();
    speech.speakScreen(['नमस्ते']);
    expect(synth.calls[0]?.options.voice).toBe(HI_IN);
    speech.setLocale('en-IN');
    expect(synth.queue).toEqual([]);
    speech.repeat();
    expect(synth.calls.at(-1)?.options.voice).toBe(EN_IN);
  });

  it('no voice for the language: nothing is spoken (never in another language), and the state says so', () => {
    const synth = new FakeSynth([EN_IN]);
    const speech = make(synth, { locale: 'hi-IN' });
    expect(speech.state.voice).toBe(false);
    speech.enable();
    speech.speakScreen(['नमस्ते']);
    expect(synth.calls).toEqual([]);
    expect(speech.state).toMatchObject({ enabled: true, voice: false, speaking: false });
  });

  it('a server voice is never used, even for the only language match', () => {
    const synth = new FakeSynth([voice('en-IN', { localService: false, default: true })]);
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['Your stay']);
    expect(synth.calls).toEqual([]);
    expect(speech.state.voice).toBe(false);
  });

  it('voices that arrive late (Chrome fills the list after load) update the state and notify', () => {
    const synth = new FakeSynth([]);
    const speech = make(synth);
    let notified = 0;
    speech.onChange(() => (notified += 1));
    expect(speech.state.voice).toBe(false);
    synth.setVoices([EN_IN]);
    expect(speech.state.voice).toBe(true);
    expect(notified).toBe(1);
    speech.enable();
    speech.speakScreen(['Hello']);
    expect(spoken(synth)).toEqual(['Hello']);
  });

  it('no speech synthesis in the browser: unavailable, and every call is harmless', () => {
    const speech = make(null);
    expect(speech.state).toEqual({ enabled: false, available: false, voice: false, speaking: false });
    speech.enable();
    speech.speakScreen(['x']);
    speech.repeat();
    speech.stop();
    speech.screenChanged();
    speech.setFamily('one-step');
    speech.setLocale('hi-IN');
    speech.disable();
    speech.dispose();
    expect(speech.state.enabled).toBe(false);
  });
});

describe('state changes', () => {
  it('notifies once per real change, not per call, and stops after unsubscribe', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    let n = 0;
    const off = speech.onChange(() => (n += 1));
    speech.stop(); // nothing changed
    speech.disable();
    expect(n).toBe(0);
    speech.enable(); // enabled
    expect(n).toBe(1);
    speech.speakScreen(['One']); // speaking
    expect(n).toBe(2);
    synth.end(); // finished
    expect(n).toBe(3);
    off();
    speech.disable();
    expect(n).toBe(3);
  });

  it('dispose stops listening to the voice list, cancels, and drops listeners', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One']);
    let n = 0;
    speech.onChange(() => (n += 1));
    speech.dispose();
    expect(synth.listeners).toBe(0);
    expect(synth.queue).toEqual([]);
    synth.setVoices([]);
    expect(n).toBe(0);
  });

  it('the controller fits the shape the catalog element asks for', () => {
    const control: SpeakControl = make();
    expect(control.state.available).toBe(true);
  });
});
