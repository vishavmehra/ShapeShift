// The two ways to hear something that are not "a new screen while speech is on": one block's "Read aloud" (a press,
// works with speech off) and a Concierge answer read sentence by sentence (flow S-21, only with speech on).
import { describe, expect, it } from 'vitest';
import { createSpeech, type SpeechOptions } from '../../src/output/speech';
import { FakeSynth } from './fake-synth';

const make = (synth: FakeSynth | null = new FakeSynth(), extra: Partial<SpeechOptions> = {}) =>
  createSpeech({ synth, locale: 'en-IN', family: 'large-simple', ...extra });
const spoken = (synth: FakeSynth): string[] => synth.calls.map((c) => c.text);

describe('speakBlock: a press on one block', () => {
  it('speaks that block even while speech is off, and speech stays off', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.speakBlock('Free cancellation until 1 January.');
    expect(spoken(synth)).toEqual(['Free cancellation until 1 January.']);
    expect(speech.state).toMatchObject({ enabled: false, speaking: true });
    synth.end();
    expect(speech.state).toMatchObject({ enabled: false, speaking: false });
    speech.speakScreen(['The next screen']);
    expect(spoken(synth)).toHaveLength(1); // a block press did not turn the screen read on
  });

  it('replaces what was playing, and is not what Repeat reads', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['One', 'Two']);
    speech.speakBlock('Just this');
    expect(synth.queue.map((c) => c.text)).toEqual(['Just this']);
    speech.repeat();
    expect(synth.queue.map((c) => c.text)).toEqual(['One', 'Two']);
  });

  it('never in lean, never with no device-local voice, never for blank text', () => {
    const lean = new FakeSynth();
    make(lean, { family: 'lean' }).speakBlock('x');
    expect(lean.calls).toEqual([]);
    const none = new FakeSynth([]);
    make(none).speakBlock('x');
    expect(none.calls).toEqual([]);
    const blank = new FakeSynth();
    make(blank).speakBlock('  ');
    expect(blank.calls).toEqual([]);
  });

  it('stop cuts it off', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.speakBlock('Long text');
    speech.stop();
    expect(synth.queue).toEqual([]);
    expect(speech.state.speaking).toBe(false);
  });
});

describe('Concierge answers, sentence by sentence (S-21)', () => {
  it('each verified sentence is queued behind the one before, as it arrives', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.beginAnswer();
    speech.speakSentence('The room costs ₹4,500.', true);
    expect(synth.queue.map((c) => c.text)).toEqual(['The room costs ₹4,500.']);
    speech.speakSentence('Breakfast is included.', true);
    expect(synth.queue.map((c) => c.text)).toEqual(['The room costs ₹4,500.', 'Breakfast is included.']);
    synth.end();
    expect(speech.state.speaking).toBe(true);
    synth.end();
    expect(speech.state.speaking).toBe(false);
    speech.speakSentence('Anything else?', true); // a slow stream: the first sentences are long finished
    expect(speech.state.speaking).toBe(true);
    expect(spoken(synth)).toEqual(['The room costs ₹4,500.', 'Breakfast is included.', 'Anything else?']);
  });

  it('is silent while speech is off, and in lean', () => {
    const off = new FakeSynth();
    const offSpeech = make(off);
    offSpeech.beginAnswer();
    offSpeech.speakSentence('Hello.', true);
    expect(off.calls).toEqual([]);
    const lean = new FakeSynth();
    const leanSpeech = make(lean, { family: 'lean' });
    leanSpeech.beginAnswer();
    leanSpeech.speakSentence('Hello.', true);
    expect(lean.calls).toEqual([]);
  });

  it('refuses anything not marked verified, even if a caller forces it', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    (speech.speakSentence as (text: string, verified: boolean) => void)('Unchecked model text.', false);
    expect(synth.calls).toEqual([]);
  });

  it('a new answer stops the old one, and Repeat reads the last answer, not the screen', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.speakScreen(['The screen']);
    speech.beginAnswer();
    expect(synth.queue).toEqual([]); // the screen read was cut: the visitor asked something
    speech.speakSentence('First answer, one.', true);
    speech.speakSentence('First answer, two.', true);
    speech.beginAnswer();
    expect(synth.queue).toEqual([]);
    speech.speakSentence('Second answer.', true);
    speech.stop();
    speech.repeat();
    expect(synth.queue.map((c) => c.text)).toEqual(['Second answer.']);
  });

  it('Repeat goes back to the screen when a screen is read after the answer, and a screen change forgets the answer', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.beginAnswer();
    speech.speakSentence('An answer.', true);
    speech.speakScreen(['A new screen']);
    speech.repeat();
    expect(synth.queue.map((c) => c.text)).toEqual(['A new screen']);
    speech.beginAnswer();
    speech.speakSentence('Another answer.', true);
    speech.screenChanged();
    speech.repeat();
    expect(synth.queue).toEqual([]);
  });

  it('a late end from a cancelled answer does not end the new one', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.beginAnswer();
    speech.speakSentence('Old.', true);
    const old = synth.calls[0]?.options;
    speech.beginAnswer();
    speech.speakSentence('New.', true);
    old?.onEnd();
    expect(speech.state.speaking).toBe(true);
  });

  it('turning speech off mid-answer stops it, and later sentences are not read', () => {
    const synth = new FakeSynth();
    const speech = make(synth);
    speech.enable();
    speech.beginAnswer();
    speech.speakSentence('One.', true);
    speech.disable();
    speech.speakSentence('Two.', true);
    expect(spoken(synth)).toEqual(['One.']);
    expect(synth.queue).toEqual([]);
  });
});
