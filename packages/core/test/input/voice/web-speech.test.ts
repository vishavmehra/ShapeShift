// The browser recognizer, with a fake SpeechRecognition. The point of most tests here is a refusal:
// it only ever runs on this device, it never opens the microphone when it cannot prove that, and it
// touches no network API of its own.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Heard, VoiceError } from '../../../src/input/voice/recognizer';
import { createWebSpeechRecognizer, mapError, P0_LANG, webSpeechCtor } from '../../../src/input/voice/web-speech';
import { fakeSpeech, type FakeOptions } from './fake-speech';

const OPTS = { lang: P0_LANG, alternatives: 3 } as const;

function setup(o: FakeOptions = {}) {
  const fake = fakeSpeech(o);
  const rec = createWebSpeechRecognizer(fake.Ctor, OPTS);
  const heard: Heard[] = [];
  const errors: VoiceError[] = [];
  let ended = 0;
  rec.onResult((h) => void heard.push(h));
  rec.onError((e) => void errors.push(e));
  rec.onEnd(() => void (ended += 1));
  return { fake, rec, heard, errors, ended: () => ended };
}

describe('finding the browser recognizer', () => {
  it('takes the standard name, then the webkit name, else nothing', () => {
    const standard = fakeSpeech().Ctor;
    const prefixed = fakeSpeech().Ctor;
    expect(webSpeechCtor({ SpeechRecognition: standard, webkitSpeechRecognition: prefixed })).toBe(standard);
    expect(webSpeechCtor({ webkitSpeechRecognition: prefixed })).toBe(prefixed);
    expect(webSpeechCtor({})).toBeUndefined();
    expect(webSpeechCtor({ SpeechRecognition: 'nope' })).toBeUndefined();
  });
});

describe('availability asks about this device only and never opens the microphone', () => {
  it.each(['unavailable', 'downloadable', 'downloading', 'available'] as const)('passes %s through', async (status) => {
    const { rec, fake } = setup({ availability: status });
    expect(await rec.availability()).toBe(status);
    expect(fake.asked.available).toEqual([{ langs: [P0_LANG], processLocally: true }]);
    expect(fake.instances).toHaveLength(0); // no recognizer was even created
  });

  it.each([
    ['an unknown answer', { availability: 'maybe' }],
    ['a refusal (permissions policy)', { availability: () => Promise.reject(new Error('NotAllowedError')) }],
    ['no static available()', { availability: 'missing' }],
    ['no processLocally attribute, so locality cannot be asked for', { noLocalAttribute: true }],
  ] as const)('is "unavailable" for %s', async (_what, o) => {
    expect(await setup(o as FakeOptions).rec.availability()).toBe('unavailable');
  });
});

describe('starting: on this device or not at all', () => {
  it('asks the browser for local recognition, one utterance, no interim guesses', () => {
    const { rec, fake } = setup();
    rec.start();
    const i = fake.last();
    expect(i.processLocally).toBe(true);
    expect(i).toMatchObject({ lang: P0_LANG, continuous: false, interimResults: false, maxAlternatives: 3, started: 1 });
  });

  it('a browser with no processLocally attribute never starts: unavailable, no server fallback', () => {
    const { rec, fake, errors } = setup({ noLocalAttribute: true });
    rec.start();
    expect(errors).toEqual(['unavailable']);
    expect(fake.last().started).toBe(0);
  });

  it('an attribute that ignores the write never starts either', () => {
    const { rec, fake, errors } = setup({ ignoreLocalWrite: true });
    rec.start();
    expect(errors).toEqual(['unavailable']);
    expect(fake.last().started).toBe(0);
  });

  it('a start that throws is "failed", and nothing stays open', () => {
    const { rec, fake, errors } = setup({ startThrows: true });
    rec.start();
    expect(errors).toEqual(['failed']);
    fake.last().final('late'); // handlers are gone
    expect(errors).toEqual(['failed']);
  });
});

describe('results', () => {
  it('a final result carries the best guess, its confidence and the others', () => {
    const { rec, fake, heard } = setup();
    rec.start();
    fake.last().final('the second one', 'the second won', 'the sacked one');
    expect(heard).toEqual([
      {
        transcript: 'the second one',
        confidence: 0.9,
        alternatives: [
          { transcript: 'the second won', confidence: 0.8 },
          { transcript: 'the sacked one', confidence: expect.closeTo(0.7, 5) },
        ],
      },
    ]);
  });

  it('interim guesses are ignored', () => {
    const { rec, fake, heard } = setup();
    rec.start();
    fake.last().interim('the sec');
    fake.last().interim('the second');
    expect(heard).toEqual([]);
    fake.last().final('the second one');
    expect(heard.map((h) => h.transcript)).toEqual(['the second one']);
  });

  it('an empty result delivers nothing', () => {
    const { rec, fake, heard } = setup();
    rec.start();
    fake.last().final();
    expect(heard).toEqual([]);
  });

  it('the end of listening is reported', () => {
    const { rec, fake, ended } = setup();
    rec.start();
    fake.last().end();
    expect(ended()).toBe(1);
  });
});

describe('errors become typed states', () => {
  it.each([
    ['no-speech', 'no-speech'],
    ['not-allowed', 'denied'],
    ['audio-capture', 'no-mic'],
    ['service-not-allowed', 'unavailable'],
    ['language-not-supported', 'unavailable'],
    ['phrases-not-supported', 'unavailable'],
    ['network', 'unavailable'],
    ['something-new', 'failed'],
  ] as const)('%s is %s', (code, typed) => {
    expect(mapError(code)).toBe(typed);
    const { rec, fake, errors } = setup();
    rec.start();
    fake.last().error(code);
    expect(errors).toEqual([typed]);
  });

  it('"aborted" is us letting go, not a fault', () => {
    expect(mapError('aborted')).toBeUndefined();
    const { rec, fake, errors } = setup();
    rec.start();
    fake.last().error('aborted');
    expect(errors).toEqual([]);
  });
});

describe('stop releases the microphone', () => {
  it('aborts the browser recognizer and drops everything still in flight', () => {
    const { rec, fake, heard, errors, ended } = setup();
    rec.start();
    const i = fake.last();
    const stale = i.onresult; // a browser event already on its way
    rec.stop();
    expect(i.aborted).toBe(1);
    i.final('too late');
    i.error('no-speech');
    i.end();
    stale?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'too late', confidence: 1 }], { isFinal: true })] });
    expect([heard, errors, ended()]).toEqual([[], [], 0]);
  });

  it('stopping when nothing listens is harmless, and a new start makes a new recognizer', () => {
    const { rec, fake } = setup();
    rec.stop();
    rec.start();
    rec.stop();
    rec.start();
    expect(fake.instances.map((i) => [i.started, i.aborted])).toEqual([[1, 1], [1, 0]]);
  });

  it('start while one is open closes the first', () => {
    const { rec, fake } = setup();
    rec.start();
    rec.start();
    expect(fake.instances.map((i) => i.aborted)).toEqual([1, 0]);
  });
});

describe('finish ends the capture but keeps what was heard', () => {
  it('uses the browser stop(), not abort(), so the result still arrives', () => {
    const { rec, fake, heard } = setup();
    rec.start();
    const i = fake.last();
    rec.finish();
    expect([i.stopped, i.aborted]).toEqual([1, 0]);
    i.final('the second one');
    expect(heard.map((h) => h.transcript)).toEqual(['the second one']);
  });

  it('does nothing when nothing is listening', () => {
    const { rec, fake } = setup();
    rec.finish();
    expect(fake.instances).toHaveLength(0);
  });
});

describe('install', () => {
  it('asks for the local language files and nothing else', async () => {
    const { rec, fake } = setup();
    expect(await rec.install()).toBe(true);
    expect(fake.asked.install).toEqual([{ langs: [P0_LANG], processLocally: true }]);
  });

  it('is false when the browser says no, throws, or has no install()', async () => {
    expect(await setup({ installResult: false }).rec.install()).toBe(false);
    expect(await setup({ installResult: 'missing' }).rec.install()).toBe(false);
  });

  it('is called in the same tick, so the click still counts as the user gesture', () => {
    const { rec, fake } = setup();
    void rec.install();
    expect(fake.asked.install).toHaveLength(1); // no await came first
  });
});

describe('no network API is touched', () => {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;
  afterEach(() => vi.unstubAllGlobals());

  it('a whole listen (available, install, start, result, error, stop) calls none of them', async () => {
    const spies = names.map((n) => vi.fn(() => { throw new Error(`${n} must not be used`); }));
    names.forEach((n, i) => vi.stubGlobal(n, spies[i]));
    const beacon = vi.fn();
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    const { rec, fake } = setup();
    await rec.availability();
    await rec.install();
    rec.start();
    fake.last().interim('hel');
    fake.last().final('help');
    fake.last().error('no-speech');
    rec.stop();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });
});
