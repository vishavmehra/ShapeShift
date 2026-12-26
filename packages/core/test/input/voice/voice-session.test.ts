// The voice session with a fake SpeechRecognition behind the real on-device adapter, the real matcher
// and ladder, and the real intent bus: what the visitor says reaches the screen only through them, the
// microphone opens only after an opt-in, and nothing leaves the device.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OtherIntent } from '../../../src/input/intent-bus';
import type { Recognizer } from '../../../src/input/voice/recognizer';
import type { Candidate, PromptKey } from '../../../src/input/voice/types';
import { createVoiceSession, type VoiceStatus } from '../../../src/input/voice/voice-session';
import { createWebSpeechRecognizer, P0_LANG } from '../../../src/input/voice/web-speech';
import { flush, makeBus } from '../bus-fixtures';
import { DIALOG, LEX, REVIEW, ROOMS } from './fixtures';
import { fakeSpeech, type Fake, type FakeOptions } from './fake-speech';

function harness(o: { fake?: FakeOptions; screen?: readonly Candidate[]; speaking?: boolean; extra?: readonly Recognizer[] } = {}) {
  const fake: Fake = fakeSpeech(o.fake);
  const statuses: VoiceStatus[] = [];
  const prompts: Array<readonly [PromptKey, readonly string[]]> = [];
  const other: OtherIntent[] = [];
  const dialogCalls: string[] = [];
  const { bus, seen, pending } = makeBus({ other: (i) => void other.push(i) });
  let screen = o.screen ?? ROOMS;
  const session = createVoiceSession({
    recognizers: [createWebSpeechRecognizer(fake.Ctor, { lang: P0_LANG, alternatives: 3 }), ...(o.extra ?? [])],
    lexicon: LEX,
    bus,
    screen: () => screen,
    speaking: () => o.speaking === true,
    dialog: { accept: () => void dialogCalls.push('accept'), decline: () => void dialogCalls.push('decline') },
    prompt: (key, args) => void prompts.push([key, args]),
    onStatus: (s) => void statuses.push(s),
  });
  const say = (...guesses: string[]): void => {
    session.talk();
    fake.last().final(...guesses);
  };
  return { fake, session, statuses, prompts, other, dialogCalls, seen, pending, bus, say, setScreen: (s: readonly Candidate[]) => void (screen = s) };
}

describe('voice is off until the visitor opts in, and the microphone with it', () => {
  it('builds with nothing asked of the browser, and Talk does nothing', () => {
    const h = harness();
    expect(h.session.status()).toBe('off');
    h.session.talk();
    expect(h.fake.instances).toHaveLength(0);
    expect(h.fake.asked.available).toHaveLength(0);
    expect(h.statuses).toEqual([]);
  });

  it('opting in checks the device and still does not open the microphone', async () => {
    const h = harness();
    expect(await h.session.enable()).toBe('ready');
    expect(h.statuses).toEqual(['checking', 'ready']);
    expect(h.fake.instances).toHaveLength(0);
    h.session.talk();
    expect(h.fake.last().started).toBe(1); // only Talk opens it
    expect(h.session.status()).toBe('listening');
  });
});

describe('no on-device recognizer: voice is unavailable and nothing else is tried', () => {
  it.each([
    ['no recognizer at all', {}, true],
    ['the browser says unavailable', { fake: { availability: 'unavailable' } }, false],
    ['the browser cannot ask for local recognition', { fake: { noLocalAttribute: true } }, false],
    ['no static available()', { fake: { availability: 'missing' } }, false],
  ] as const)('%s', async (_what, o, empty) => {
    const h = harness(o as Parameters<typeof harness>[0]);
    const session = empty
      ? createVoiceSession({ recognizers: [], lexicon: LEX, bus: h.bus, screen: () => ROOMS, dialog: { accept: () => undefined, decline: () => undefined }, prompt: () => undefined, onStatus: () => undefined })
      : h.session;
    expect(await session.enable()).toBe('unavailable');
    session.talk();
    expect(h.fake.instances).toHaveLength(0);
  });

  it('a recognizer that fails to start locally at Talk ends as unavailable, and Talk is then inert', async () => {
    const h = harness({ fake: { ignoreLocalWrite: true } });
    await h.session.enable(); // the static says "available" but the instance cannot be made local
    h.session.talk();
    expect(h.session.status()).toBe('unavailable');
    expect(h.fake.last().started).toBe(0);
    h.session.talk();
    expect(h.fake.instances).toHaveLength(1);
  });
});

describe('the language files', () => {
  it('"downloadable" needs the visitor to install; Talk waits; then it is ready', async () => {
    const h = harness({ fake: { availability: 'downloadable' } });
    expect(await h.session.enable()).toBe('needs-install');
    h.session.talk();
    expect(h.fake.instances).toHaveLength(0);
    const done = h.session.install();
    expect(h.fake.asked.install).toHaveLength(1); // asked in the same tick as the click
    expect(h.session.status()).toBe('installing');
    expect(await done).toBe('ready');
    expect(h.fake.asked.install).toEqual([{ langs: [P0_LANG], processLocally: true }]);
  });

  it('a download that is refused goes back to needing it', async () => {
    const h = harness({ fake: { availability: 'downloadable', installResult: false } });
    await h.session.enable();
    expect(await h.session.install()).toBe('needs-install');
  });

  it('install does nothing unless it is needed', async () => {
    const h = harness();
    await h.session.enable();
    expect(await h.session.install()).toBe('ready');
    expect(h.fake.asked.install).toHaveLength(0);
  });
});

describe('the Moonshine slot: one more recognizer in the list', () => {
  const stub = (answer: 'unavailable' | 'downloadable' | 'available') => {
    const calls: string[] = [];
    const rec: Recognizer = {
      availability: () => Promise.resolve(answer),
      install: () => Promise.resolve(true),
      start: () => void calls.push('start'),
      finish: () => void calls.push('finish'),
      stop: () => void calls.push('stop'),
      onResult: () => undefined,
      onError: () => undefined,
      onEnd: () => undefined,
    };
    return { rec, calls };
  };

  it('is used when the browser one is unavailable', async () => {
    const m = stub('available');
    const h = harness({ fake: { availability: 'unavailable' }, extra: [m.rec] });
    expect(await h.session.enable()).toBe('ready');
    h.session.talk();
    expect(m.calls).toEqual(['start']);
    expect(h.fake.instances).toHaveLength(0);
  });

  it('one that is ready now beats one that must be downloaded first', async () => {
    const m = stub('available');
    const h = harness({ fake: { availability: 'downloadable' }, extra: [m.rec] });
    expect(await h.session.enable()).toBe('ready');
  });

  it('the session drops a result that arrives after Stop, a screen change or Off, whatever the recognizer does', async () => {
    let deliver: (text: string) => void = () => undefined;
    const late: Recognizer = {
      ...stub('available').rec,
      onResult: (handler) => void (deliver = (transcript) => handler({ transcript, confidence: 1, alternatives: [] })),
    };
    const h = harness({ fake: { availability: 'unavailable' }, extra: [late] });
    await h.session.enable();
    deliver('the second one'); // never asked to listen
    for (const end of [() => h.session.stop(), () => h.session.screenChanged(), () => h.session.disable()]) {
      if (h.session.status() === 'off') await h.session.enable();
      h.session.talk();
      end();
      deliver('the second one');
    }
    expect(h.seen).toEqual([]);
    expect(h.prompts).toEqual([]);
    if (h.session.status() === 'off') await h.session.enable();
    h.session.talk();
    deliver('the second one'); // and when it is asked to listen, it counts
    expect(h.seen).toHaveLength(1);
  });

  it('a recognizer whose availability throws counts as unavailable', async () => {
    const m = stub('available');
    const broken: Recognizer = { ...m.rec, availability: () => Promise.reject(new Error('boom')) };
    const h = harness({ fake: { availability: 'unavailable' }, extra: [broken] });
    expect(await h.session.enable()).toBe('unavailable');
  });
});

describe('what is heard reaches the screen only through the matcher and the bus', () => {
  it('a final result presses through the bus, labelled voice, and the microphone is closed after it', async () => {
    const h = harness();
    await h.session.enable();
    h.say('the second one');
    expect(h.seen).toEqual([{ action: '$flow.choose', values: { room: 'r2' }, via: 'voice' }]);
    expect(h.session.status()).toBe('ready');
    expect(h.fake.last().aborted).toBe(1); // one utterance per press of Talk
    expect(h.statuses).toEqual(['checking', 'ready', 'listening', 'ready']);
  });

  it('interim guesses are ignored, and it keeps listening for the final one', async () => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    h.fake.last().interim('the second one');
    expect(h.seen).toEqual([]);
    expect(h.session.status()).toBe('listening');
    h.fake.last().final('the first one');
    expect(h.seen).toHaveLength(1);
  });

  it('only the best guess is read: a runner-up that would match never acts', async () => {
    const h = harness();
    await h.session.enable();
    h.say('banana', 'the first one');
    expect(h.seen).toEqual([]);
    expect(h.prompts).toEqual([['input.voice.none', []]]);
  });

  it('a command and a question go to the bus as non-press intents', async () => {
    const h = harness();
    await h.session.enable();
    h.say('help');
    h.say('is the garden room quiet?');
    expect(h.other).toEqual([{ kind: 'help' }, { kind: 'say', text: 'is the garden room quiet?' }]);
    expect(h.seen).toEqual([]);
  });

  it('unsure asks "Did you mean" through a copy key', async () => {
    const h = harness();
    await h.session.enable();
    h.say('garden');
    expect(h.prompts[0]?.[0]).toMatch(/^input\.voice\.ask/);
    expect(h.seen).toEqual([]);
  });

  it('a press the bus refuses (busy) tells the visitor and does nothing else', async () => {
    const h = harness();
    await h.session.enable();
    h.bus.submit({ action: '$flow.book_room' }); // an earlier action is still being answered
    h.say('the second one');
    expect(h.prompts).toEqual([['input.voice.refused', []]]);
    h.pending[0]?.settle();
    await flush();
    h.say('the second one');
    expect(h.seen.map((t) => t.via)).toEqual(['touch', 'voice']);
  });

  it('speech heard while the device itself is speaking counts for nothing', async () => {
    const h = harness({ speaking: true });
    await h.session.enable();
    h.say('the second one');
    expect(h.seen).toEqual([]);
    expect(h.prompts).toEqual([]);
  });
});

describe('voice never completes an irreversible action by itself (PR-18)', () => {
  it('"book this room" only opens the dialog; accepting needs the dialog event and a later explicit phrase', async () => {
    const h = harness({ screen: REVIEW });
    await h.session.enable();
    h.say('book this room');
    expect(h.seen.map((t) => t.action)).toEqual(['$flow.continue']); // the press that opens the runtime's dialog
    expect(h.dialogCalls).toEqual([]);
    h.say('confirm'); // no dialog is open: this is not an answer to anything
    expect(h.dialogCalls).toEqual([]);

    h.session.dialog(DIALOG);
    h.say('yes');
    expect(h.dialogCalls).toEqual([]);
    expect(h.prompts.at(-1)).toEqual(['input.voice.confirm.prompt', [DIALOG.accept]]);
    h.say('yes go ahead');
    expect(h.dialogCalls).toEqual(['accept']);
  });

  it('"no" declines, and a dialog closed by any means leaves nothing to accept', async () => {
    const h = harness({ screen: REVIEW });
    await h.session.enable();
    h.session.dialog(DIALOG);
    h.say('no');
    expect(h.dialogCalls).toEqual(['decline']);
    h.session.dialog(DIALOG);
    h.session.dialog(null);
    h.say('confirm');
    expect(h.dialogCalls).toEqual(['decline']);
  });

  it('one utterance cannot press and confirm', async () => {
    const h = harness({ screen: REVIEW });
    await h.session.enable();
    h.say('book this room and confirm');
    expect(h.dialogCalls).toEqual([]);
  });
});

describe('letting go of Talk', () => {
  it('endTalk closes the capture, shows "transcribing", and the result still acts', async () => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    h.session.endTalk();
    expect(h.session.status()).toBe('transcribing');
    expect(h.fake.last().stopped).toBe(1);
    h.fake.last().final('the second one');
    expect(h.seen).toHaveLength(1);
    expect(h.session.status()).toBe('ready');
  });

  it('stop() or a screen change while transcribing drops the result', async () => {
    for (const drop of [(s: ReturnType<typeof harness>) => s.session.stop(), (s: ReturnType<typeof harness>) => s.session.screenChanged()]) {
      const h = harness();
      await h.session.enable();
      h.session.talk();
      h.session.endTalk();
      const i = h.fake.last();
      drop(h);
      i.final('the second one');
      expect(h.seen).toEqual([]);
      expect(h.session.status()).toBe('ready');
    }
  });

  it('endTalk when not listening does nothing', async () => {
    const h = harness();
    h.session.endTalk();
    await h.session.enable();
    h.session.endTalk();
    expect(h.session.status()).toBe('ready');
    expect(h.fake.instances).toHaveLength(0);
  });

  it('turning voice off frees what the recognizer loaded', async () => {
    const calls: string[] = [];
    const rec: Recognizer = {
      availability: () => Promise.resolve('available'),
      install: () => Promise.resolve(true),
      start: () => undefined,
      finish: () => undefined,
      stop: () => void calls.push('stop'),
      unload: () => void calls.push('unload'),
      onResult: () => undefined,
      onError: () => undefined,
      onEnd: () => undefined,
    };
    const h = harness({ fake: { availability: 'unavailable' }, extra: [rec] });
    await h.session.enable();
    h.session.disable();
    expect(calls).toEqual(['stop', 'unload']);
  });
});

describe('errors become statuses and the microphone is released', () => {
  it.each([
    ['no-speech', 'ready', 'input.voice.none'],
    ['not-allowed', 'denied', undefined],
    ['audio-capture', 'no-mic', undefined],
    ['language-not-supported', 'unavailable', undefined],
    ['network', 'unavailable', undefined],
    ['something-new', 'ready', 'input.voice.failed'],
  ] as const)('%s ends as %s', async (code, status, prompt) => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    h.fake.last().error(code);
    expect(h.session.status()).toBe(status);
    expect(h.prompts.map(([k]) => k)).toEqual(prompt === undefined ? [] : [prompt]);
    expect(h.fake.last().aborted).toBe(1);
    h.fake.last().end(); // the browser's own end event changes nothing
    expect(h.session.status()).toBe(status);
  });

  it('after "denied" the visitor can enable again once they have allowed the microphone', async () => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    h.fake.last().error('not-allowed');
    expect(await h.session.enable()).toBe('ready');
  });

  it('listening that ends with neither words nor error says it did not catch that', async () => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    h.fake.last().end();
    expect(h.session.status()).toBe('ready');
    expect(h.prompts).toEqual([['input.voice.none', []]]);
  });
});

describe('stop, screen change and off release the microphone and drop what was in flight', () => {
  it.each([
    ['stop()', (s: ReturnType<typeof harness>) => s.session.stop(), 'ready'],
    ['screenChanged()', (s: ReturnType<typeof harness>) => s.session.screenChanged(), 'ready'],
    ['disable()', (s: ReturnType<typeof harness>) => s.session.disable(), 'off'],
  ] as const)('%s', async (_name, act, status) => {
    const h = harness();
    await h.session.enable();
    h.session.talk();
    const i = h.fake.last();
    act(h);
    expect(i.aborted).toBe(1);
    expect(h.session.status()).toBe(status);
    i.final('the second one'); // words that were already on their way
    i.end();
    expect(h.seen).toEqual([]);
    expect(h.prompts).toEqual([]);
  });

  it('screenChanged while not listening does nothing', async () => {
    const h = harness();
    await h.session.enable();
    h.session.screenChanged();
    expect(h.fake.instances).toHaveLength(0);
    expect(h.session.status()).toBe('ready');
  });

  it('off while the opt-in check is still running keeps voice off', async () => {
    const h = harness();
    const pending = h.session.enable();
    h.session.disable();
    expect(await pending).toBe('off');
    h.session.talk();
    expect(h.fake.instances).toHaveLength(0);
  });

  it('off then on again works from scratch', async () => {
    const h = harness();
    await h.session.enable();
    h.session.disable();
    expect(await h.session.enable()).toBe('ready');
    h.say('the first one');
    expect(h.seen).toHaveLength(1);
  });
});

describe('no network API is touched', () => {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;
  afterEach(() => vi.unstubAllGlobals());

  it('a whole session (opt in, install, talk, a press, an error, off) calls none of them', async () => {
    const spies = names.map((n) => vi.fn(() => { throw new Error(`${n} must not be used`); }));
    names.forEach((n, i) => vi.stubGlobal(n, spies[i]));
    const beacon = vi.fn();
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    const h = harness({ fake: { availability: 'downloadable' } });
    await h.session.enable();
    await h.session.install();
    h.say('the first one');
    h.session.talk();
    h.fake.last().error('no-speech');
    h.session.disable();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(h.seen).toHaveLength(1);
  });
});
