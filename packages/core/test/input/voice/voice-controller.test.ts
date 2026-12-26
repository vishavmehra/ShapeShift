// The voice controller with a fake recognizer, the real matcher, ladder, session and intent bus, and a fake dialog
// watcher: the opt-in steps, what is shown, and that a spoken "book" only opens the runtime's dialog while a bare
// "yes" never answers it (the three rungs of flow.md S-22), all without a browser.
import { describe, expect, it } from 'vitest';
import { copy } from '../controls/copy-fixture';
import type { DialogView } from '../../../src/input/voice/ladder';
import type { Availability, Heard, Recognizer, VoiceError } from '../../../src/input/voice/recognizer';
import { createVoiceController } from '../../../src/input/voice/voice-controller';
import type { Candidate } from '../../../src/input/voice/types';
import { makeBus } from '../bus-fixtures';
import { DIALOG, REVIEW, ROOMS } from './fixtures';

function fakeRecognizer(o: { availability?: Availability; installBytes?: number; installFails?: boolean } = {}) {
  let availability: Availability = o.availability ?? 'available';
  let onResult: (h: Heard) => void = () => undefined;
  let onError: (e: VoiceError) => void = () => undefined;
  let onProgress: (done: number, total: number) => void = () => undefined;
  const calls = { start: 0, finish: 0, stop: 0, install: 0, unload: 0 };
  const rec: Recognizer = {
    ...(o.installBytes === undefined ? {} : { installBytes: o.installBytes }),
    availability: () => Promise.resolve(availability),
    install: () => {
      calls.install += 1;
      onProgress(25_000_000, 50_000_000);
      if (o.installFails === true) return Promise.resolve(false);
      availability = 'available';
      return Promise.resolve(true);
    },
    start: () => void (calls.start += 1),
    finish: () => void (calls.finish += 1),
    stop: () => void (calls.stop += 1),
    unload: () => void (calls.unload += 1),
    onResult: (h) => void (onResult = h),
    onError: (h) => void (onError = h),
    onEnd: () => undefined,
    onProgress: (h) => void (onProgress = h),
  };
  return { rec, calls, hear: (transcript: string) => onResult({ transcript, confidence: 1, alternatives: [] }), fail: (e: VoiceError) => onError(e) };
}

function harness(o: Parameters<typeof fakeRecognizer>[0] = {}, initial: readonly Candidate[] = ROOMS) {
  const r = fakeRecognizer(o);
  const { bus, seen } = makeBus();
  let screen = initial;
  let watching = 0;
  let stopped = 0;
  const clicks: string[] = [];
  let show: (v: DialogView | null) => void = () => undefined;
  const port = createVoiceController({
    recognizers: [r.rec],
    copy,
    bus,
    screen: () => screen,
    watchDialog(onView) {
      watching += 1;
      show = onView;
      return { accept: () => void clicks.push('accept'), decline: () => void clicks.push('decline'), stop: () => void (stopped += 1) };
    },
  });
  let changes = 0;
  port.subscribe(() => void (changes += 1));
  const say = (text: string): void => {
    port.talk(); // ready: start (or already listening: Done)
    r.hear(text);
  };
  return { r, port, seen, clicks, setScreen: (s: readonly Candidate[]) => void (screen = s), watching: () => watching, stopped: () => stopped, openDialog: (v: DialogView | null) => show(v), changes: () => changes, say };
}

describe('opt-in steps', () => {
  it('builds with nothing asked: off, no dialog watcher, no microphone', () => {
    const h = harness();
    expect(h.port.state()).toEqual({ status: 'off', progress: undefined, sizeMb: undefined, message: undefined, dialogOpen: false });
    h.port.talk();
    expect(h.r.calls.start).toBe(0);
    expect(h.watching()).toBe(0);
  });

  it('enable checks the device and starts the dialog watcher; the microphone stays closed until Talk', async () => {
    const h = harness();
    await h.port.enable();
    expect(h.port.state().status).toBe('ready');
    expect(h.watching()).toBe(1);
    expect(h.r.calls.start).toBe(0);
    h.port.talk();
    expect(h.r.calls).toMatchObject({ start: 1, finish: 0 });
    expect(h.port.state().status).toBe('listening');
  });

  it('Talk again while listening is Done: the microphone closes and the words are worked out', async () => {
    const h = harness();
    await h.port.enable();
    h.port.talk();
    h.port.talk();
    expect(h.r.calls.finish).toBe(1);
    expect(h.port.state().status).toBe('transcribing');
  });

  it('Stop listening drops the utterance; a late result is ignored', async () => {
    const h = harness();
    await h.port.enable();
    h.port.talk();
    h.port.stop();
    expect(h.port.state().status).toBe('ready');
    h.r.hear('garden room');
    expect(h.seen).toEqual([]);
  });

  it('a download is offered with its size, and shows progress while it runs', async () => {
    const h = harness({ availability: 'downloadable', installBytes: 46_300_000 });
    await h.port.enable();
    expect(h.port.state()).toMatchObject({ status: 'needs-install', sizeMb: 46 });
    h.port.install();
    expect(h.r.calls.install).toBe(1); // in the same turn as the click
    expect(h.port.state().status).toBe('installing');
    expect(h.port.state().progress).toBe(0.5);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.port.state()).toMatchObject({ status: 'ready', progress: undefined });
  });

  it('a download that fails (or a file that does not match its hash) is said in words, and the same button tries again', async () => {
    const h = harness({ availability: 'downloadable', installBytes: 46_300_000, installFails: true });
    await h.port.enable();
    h.port.install();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.port.state()).toMatchObject({ status: 'needs-install', message: { key: 'input.voice.install.failed' } });
    h.port.install(); // a retry starts clean
    expect(h.port.state()).toMatchObject({ status: 'installing', message: undefined });
    expect(h.r.calls.start).toBe(0); // and the microphone was never opened
  });

  it('turn off closes everything: recognizer freed, watcher stopped, message cleared; turning on again works', async () => {
    const h = harness();
    await h.port.enable();
    h.port.off();
    expect(h.port.state().status).toBe('off');
    expect(h.r.calls.unload).toBe(1);
    expect(h.stopped()).toBe(1);
    await h.port.enable();
    expect(h.port.state().status).toBe('ready');
    expect(h.watching()).toBe(2);
  });

  it('no recognizer works here: unavailable, and the microphone is never opened', async () => {
    const h = harness({ availability: 'unavailable' });
    await h.port.enable();
    expect(h.port.state().status).toBe('unavailable');
    h.port.talk();
    expect(h.r.calls.start).toBe(0);
  });
});

describe('what is heard', () => {
  it('"garden room" presses option 1 through the bus, as voice', async () => {
    const h = harness();
    await h.port.enable();
    h.say('garden room');
    expect(h.seen).toHaveLength(1);
    expect(h.seen[0]?.via).toBe('voice');
  });

  it('a near miss asks "Did you mean ...?" as a message with the label, cleared on the next Talk and on a screen change', async () => {
    const h = harness();
    await h.port.enable();
    h.say('garden');
    const message = h.port.state().message;
    expect(message?.key).toBe('input.voice.ask');
    expect(message?.values).toEqual({ option: expect.stringContaining('Garden') });
    h.port.screenChanged();
    expect(h.port.state().message).toBeUndefined();
    h.say('garden');
    expect(h.port.state().message).toBeDefined();
    h.port.talk();
    expect(h.port.state().message).toBeUndefined();
  });

  it('a recognizer that fails shows as a message and Talk works again', async () => {
    const h = harness();
    await h.port.enable();
    h.port.talk();
    h.r.fail('failed');
    expect(h.port.state()).toMatchObject({ status: 'ready', message: { key: 'input.voice.failed' } });
  });

  it('a denied microphone is a status of its own', async () => {
    const h = harness();
    await h.port.enable();
    h.port.talk();
    h.r.fail('denied');
    expect(h.port.state().status).toBe('denied');
  });

  it('a screen change while listening drops the half-heard utterance', async () => {
    const h = harness();
    await h.port.enable();
    h.port.talk();
    h.port.screenChanged();
    expect(h.port.state().status).toBe('ready');
    h.r.hear('garden room');
    expect(h.seen).toEqual([]);
  });
});

describe('the confirm ladder through the controller: voice never completes an irreversible action alone', () => {
  async function atReview() {
    const h = harness({}, REVIEW);
    await h.port.enable();
    return h;
  }

  it('"book this room" only presses the button, which opens the runtime dialog; nothing is accepted', async () => {
    const h = await atReview();
    h.say('book this room');
    expect(h.seen).toHaveLength(1); // the press that opens the runtime's dialog
    expect(h.clicks).toEqual([]);
  });

  it('with the dialog open, a bare "yes", "ok", "sure" and a "yes" inside a longer sentence do not accept; "no" declines', async () => {
    const h = await atReview();
    h.say('book this room');
    h.openDialog(DIALOG);
    for (const words of ['yes', 'ok', 'sure', 'yes please book it for me']) h.say(words);
    expect(h.clicks).toEqual([]);
    h.say('no');
    expect(h.clicks).toEqual(['decline']);
  });

  it('the dialog\'s own visible accept label, said whole, accepts (the words on the button are the words to say)', async () => {
    const h = await atReview();
    h.say('book this room');
    h.openDialog(DIALOG);
    h.say('yes go ahead'); // DIALOG.accept is "Yes, go ahead"
    expect(h.clicks).toEqual(['accept']);
  });

  it('only the explicit phrase or the dialog\'s own visible label accepts, and only while the dialog is open', async () => {
    const h = await atReview();
    h.say('confirm'); // no dialog yet: nothing to confirm
    expect(h.clicks).toEqual([]);
    h.say('book this room');
    h.openDialog(DIALOG);
    h.say('confirm');
    expect(h.clicks).toEqual(['accept']);
    h.openDialog(null);
    h.say('confirm');
    expect(h.clicks).toEqual(['accept']); // closed: a second "confirm" does nothing
  });

  it('a dialog closed by any means returns the ladder to selecting', async () => {
    const h = await atReview();
    h.say('book this room');
    h.openDialog(DIALOG);
    h.openDialog(null);
    h.say('yes');
    expect(h.clicks).toEqual([]);
  });
});

describe('Talk inside the runtime\u2019s confirmation dialog (NEW-1)', () => {
  const OPEN = { accept: 'Yes, go ahead', decline: 'No, go back' };

  it('an open dialog is part of the state, with the phrase that confirms as the message; closing it clears both', async () => {
    const h = harness();
    await h.port.enable();
    h.openDialog(OPEN);
    expect(h.port.state()).toMatchObject({ dialogOpen: true, message: { key: 'input.voice.confirm.prompt', values: { accept: 'Yes, go ahead' } } });
    h.openDialog(null);
    expect(h.port.state()).toMatchObject({ dialogOpen: false, message: undefined });
  });

  it('one utterance per press: with the dialog open Talk listens once, and nothing opens the microphone by itself', async () => {
    const h = harness();
    await h.port.enable();
    h.openDialog(OPEN);
    expect(h.r.calls.start).toBe(0); // the dialog opening does not start listening
    h.say('banana'); // one press, one utterance
    expect(h.r.calls.start).toBe(1);
    expect(h.port.state().status).toBe('ready');
    await Promise.resolve();
    expect(h.r.calls.start).toBe(1); // and it does not re-arm
    expect(h.clicks).toEqual([]);
  });

  it('a turn that hears nothing useful leaves the confirm phrase on screen; hearing it clicks the dialog\u2019s real accept once', async () => {
    const h = harness();
    await h.port.enable();
    h.openDialog(OPEN);
    h.say('hmm');
    expect(h.port.state().message).toMatchObject({ key: 'input.voice.confirm.prompt' });
    h.say('confirm');
    expect(h.clicks).toEqual(['accept']);
  });

  it('misheard near the phrase never accepts; "no" declines', async () => {
    const h = harness();
    await h.port.enable();
    h.openDialog(OPEN);
    for (const words of ['confirmed', 'conform', 'con firm', 'yes', 'yes go ahead please']) h.say(words);
    expect(h.clicks).toEqual([]);
    h.say('no');
    expect(h.clicks).toEqual(['decline']);
  });

  it('turning voice off forgets the dialog', async () => {
    const h = harness();
    await h.port.enable();
    h.openDialog(OPEN);
    h.port.off();
    expect(h.port.state()).toMatchObject({ dialogOpen: false, message: undefined });
  });
});
