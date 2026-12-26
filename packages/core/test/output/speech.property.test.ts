// The two promises of speech output, as properties over random sequences of everything a visitor, the shell or the
// browser can do (positive and negative, like the invariants):
//   S-A  Off by default: a controller whose `enable()` is never called and that is never given a block press never speaks.
//   S-B  Never in lean: a `speak` happens only while the mode is not lean and either the visitor has speech on or this
//        very call is a press on one block, judged by a plain reference model that shares no code with the controller.
// plus the stop guarantee (nothing is playing after a stop, a screen change, a switch to lean or a language change)
// and the witnesses that keep the properties from being vacuous (an enabled, non-lean controller does speak).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PresetFamily } from '../../src/types/profile';
import { createSpeech } from '../../src/output/speech';
import { FakeSynth, voice } from './fake-synth';

type Op =
  | { k: 'enable' }
  | { k: 'disable' }
  | { k: 'screen'; texts: string[] }
  | { k: 'repeat' }
  | { k: 'stop' }
  | { k: 'changed' }
  | { k: 'family'; f: PresetFamily }
  | { k: 'locale'; l: string }
  | { k: 'end' }
  | { k: 'fail' }
  | { k: 'voices'; on: boolean }
  | { k: 'block'; text: string }
  | { k: 'answer' }
  | { k: 'sentence'; text: string };

const FAMILIES: readonly PresetFamily[] = ['lean', 'large-simple', 'one-step'];
const text = fc.constantFrom('Your stay', 'Total 4,500 rupees', 'Non-refundable', '', ' ');
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ k: 'enable' }),
  fc.constant<Op>({ k: 'disable' }),
  fc.array(text, { maxLength: 4 }).map((texts): Op => ({ k: 'screen', texts })),
  fc.constant<Op>({ k: 'repeat' }),
  fc.constant<Op>({ k: 'stop' }),
  fc.constant<Op>({ k: 'changed' }),
  fc.constantFrom(...FAMILIES).map((f): Op => ({ k: 'family', f })),
  fc.constantFrom('en-IN', 'hi-IN', 'fr-FR').map((l): Op => ({ k: 'locale', l })),
  fc.constant<Op>({ k: 'end' }),
  fc.constant<Op>({ k: 'fail' }),
  fc.boolean().map((on): Op => ({ k: 'voices', on })),
  text.map((t): Op => ({ k: 'block', text: t })),
  fc.constant<Op>({ k: 'answer' }),
  text.map((t): Op => ({ k: 'sentence', text: t })),
);
const ops = fc.array(op, { maxLength: 40 });
const family = fc.constantFrom(...FAMILIES);

interface Run {
  /** Every `speak` call, with what the reference model said at that moment. */
  readonly spokeWhen: { enabled: boolean; family: PresetFamily; press: boolean }[];
  readonly synth: FakeSynth;
  /** Times a stopper (stop, a new screen, lean, a language change, off) cut off something that was playing. */
  readonly cuts: string[];
  /** Times something was still playing after a stopper: always empty. */
  readonly leaks: string[];
}

/** Plays the ops on a real controller and, beside it, on a reference model of just the two promises. */
function play(start: PresetFamily, script: readonly Op[], allow: (o: Op) => boolean = () => true): Run {
  const synth = new FakeSynth([voice('en-IN'), voice('hi-IN')]);
  const speech = createSpeech({ synth, locale: 'en-IN', family: start });
  const model = { enabled: false, family: start };
  const spokeWhen: Run['spokeWhen'] = [];
  const cuts: string[] = [];
  const leaks: string[] = [];
  let locale = 'en-IN';
  const seen = { n: 0 };
  const stopper = (name: string, act: () => void): void => {
    const before = synth.queue.length;
    act();
    if (before > 0) cuts.push(name);
    if (synth.queue.length > 0) leaks.push(name);
  };
  let press = false; // the op being played is a press on one block
  const note = (): void => {
    for (; seen.n < synth.calls.length; seen.n += 1) spokeWhen.push({ ...model, press });
  };
  for (const o of script.filter(allow)) {
    press = o.k === 'block';
    switch (o.k) {
      case 'enable':
        if (model.family !== 'lean') model.enabled = true;
        speech.enable();
        break;
      case 'disable':
        model.enabled = false;
        stopper('disable', () => speech.disable());
        break;
      case 'screen':
        speech.speakScreen(o.texts);
        break;
      case 'repeat':
        speech.repeat();
        break;
      case 'stop':
        stopper('stop', () => speech.stop());
        break;
      case 'changed':
        stopper('screenChanged', () => speech.screenChanged());
        break;
      case 'family':
        model.family = o.f;
        if (o.f === 'lean') model.enabled = false;
        if (o.f === 'lean') stopper('lean', () => speech.setFamily(o.f));
        else speech.setFamily(o.f);
        break;
      case 'locale':
        if (o.l !== locale) stopper('locale', () => speech.setLocale(o.l));
        locale = o.l;
        break;
      case 'end':
        synth.end();
        break;
      case 'fail':
        synth.fail();
        break;
      case 'voices':
        synth.setVoices(o.on ? [voice('en-IN'), voice('hi-IN')] : []);
        break;
      case 'block':
        speech.speakBlock(o.text);
        break;
      case 'answer':
        stopper('answer', () => speech.beginAnswer());
        break;
      case 'sentence':
        speech.speakSentence(o.text, true);
        break;
    }
    note();
    // The state the control draws from is always true to the model of the two promises.
    expect(speech.state.enabled).toBe(model.enabled);
    expect(speech.state.available).toBe(model.family !== 'lean');
    if (speech.state.speaking) expect(synth.queue.length).toBeGreaterThan(0);
    if (!speech.state.speaking) expect(synth.queue.length).toBe(0);
  }
  return { spokeWhen, synth, cuts, leaks };
}

describe('S-A off by default (PR-S1)', () => {
  it('positive: with no enable() and no block press in the script, nothing is ever spoken', () => {
    fc.assert(
      fc.property(family, ops, (start, script) => {
        expect(play(start, script, (o) => o.k !== 'enable' && o.k !== 'block').synth.calls).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('negative (witness): with enable() allowed, scripts do speak, so the property above can fail', () => {
    const script: Op[] = [{ k: 'enable' }, { k: 'screen', texts: ['Your stay'] }];
    expect(play('large-simple', script).synth.calls).toHaveLength(1);
    expect(play('large-simple', script, (o) => o.k !== 'enable').synth.calls).toHaveLength(0);
    // a block press is the one other way in, and it is a request of its own
    expect(play('large-simple', [{ k: 'block', text: 'x' }]).synth.calls).toHaveLength(1);
  });
});

describe('S-B never in lean (PR-S2)', () => {
  it('positive: every speak happens with speech on and the mode not lean', () => {
    fc.assert(
      fc.property(family, ops, (start, script) => {
        for (const at of play(start, script).spokeWhen) {
          expect(at.enabled || at.press).toBe(true);
          expect(at.family).not.toBe('lean');
        }
      }),
      { numRuns: 400 },
    );
  });

  it('positive: a controller that starts in lean and stays there never speaks, whatever it is told (screens, blocks, answers)', () => {
    fc.assert(
      fc.property(ops, (script) => {
        const lean = script.filter((o) => o.k !== 'family');
        expect(play('lean', lean).synth.calls).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('negative (witness): scripts that reach an enabled non-lean state do speak, and ones that end in lean stop', () => {
    expect(play('one-step', [{ k: 'enable' }, { k: 'screen', texts: ['a', 'b'] }]).spokeWhen).toEqual([
      { enabled: true, family: 'one-step', press: false },
      { enabled: true, family: 'one-step', press: false },
    ]);
    expect(play('one-step', [{ k: 'block', text: 'a' }]).spokeWhen).toEqual([{ enabled: false, family: 'one-step', press: true }]);
    expect(play('lean', [{ k: 'block', text: 'a' }, { k: 'answer' }, { k: 'sentence', text: 'b' }]).synth.calls).toEqual([]);
    const toLean = play('one-step', [{ k: 'enable' }, { k: 'screen', texts: ['a'] }, { k: 'family', f: 'lean' }]);
    expect(toLean.synth.queue).toEqual([]);
    expect(toLean.cuts).toEqual(['lean']);
  });
});

describe('stop guarantee (PR-S3)', () => {
  it('positive: after a stop, a screen change, a switch to lean, a language change, a new answer or turning off, nothing is playing', () => {
    fc.assert(
      fc.property(family, ops, (start, script) => {
        expect(play(start, script).leaks).toEqual([]);
      }),
      { numRuns: 400 },
    );
  });

  it('negative (witness): a stopper really does cut off speech that was playing', () => {
    const playing: Op[] = [{ k: 'enable' }, { k: 'screen', texts: ['a', 'b'] }];
    for (const [stopper, name] of [
      [{ k: 'stop' }, 'stop'],
      [{ k: 'changed' }, 'screenChanged'],
      [{ k: 'family', f: 'lean' }, 'lean'],
      [{ k: 'locale', l: 'hi-IN' }, 'locale'],
      [{ k: 'disable' }, 'disable'],
      [{ k: 'answer' }, 'answer'],
    ] as const) {
      const run = play('large-simple', [...playing, stopper]);
      expect(run.cuts, name).toEqual([name]);
      expect(run.leaks, name).toEqual([]);
      expect(run.synth.queue, name).toEqual([]);
    }
  });
});
