// The intent bus (input/intent-bus.ts): routing, modality labels, the stale and busy refusals, and
// that a sink that fails or throws never leaves the door shut.
import { describe, expect, it } from 'vitest';
import { createIntentBus, type OtherIntent } from '../../src/input/intent-bus';
import type { InputModality } from '../../src/types';
import { flush, makeBus, manualSink, tapOf } from './bus-fixtures';

describe('submit', () => {
  it('hands an allowed Tap to the sink and answers when the sink does', async () => {
    const { bus, seen, pending } = makeBus();
    const r = bus.submit(tapOf('continue'));
    expect(r.ok).toBe(true);
    expect(seen).toHaveLength(1);
    pending[0]?.settle(true);
    if (r.ok) expect(await r.done).toBe(true);
  });

  it('refuses a second Tap while the first is unanswered, and takes the next one after', async () => {
    const { bus, seen, pending } = makeBus();
    expect(bus.submit(tapOf('book_room')).ok).toBe(true);
    expect(bus.submit(tapOf('book_room'))).toEqual({ ok: false, reason: 'busy' });
    expect(seen).toHaveLength(1);
    pending[0]?.settle(true);
    await flush();
    expect(bus.submit(tapOf('back')).ok).toBe(true);
    expect(seen).toHaveLength(2);
  });

  it('refuses a Tap from a screen that is no longer the current one, and never queues it', async () => {
    const { bus, seen } = makeBus();
    let current = true;
    expect(bus.submit(tapOf('continue'), () => current).ok).toBe(true);
    current = false;
    await flush();
    expect(bus.submit(tapOf('continue'), () => current)).toEqual({ ok: false, reason: 'stale' });
    expect(seen).toHaveLength(1);
  });

  it('a stale Tap does not take the door: the answer to the first one is still awaited', () => {
    const { bus, seen } = makeBus();
    expect(bus.submit(tapOf('continue'), () => false).ok).toBe(false);
    expect(bus.submit(tapOf('continue')).ok).toBe(true);
    expect(seen).toHaveLength(1);
  });

  it('opens the door again when the sink rejects, so the screen is not stuck', async () => {
    const { bus, pending } = makeBus();
    const r = bus.submit(tapOf('hold_room'));
    pending[0]?.fail();
    if (r.ok) await expect(r.done).rejects.toThrow('sink failed');
    await flush();
    expect(bus.submit(tapOf('back')).ok).toBe(true);
  });

  it('opens the door again when the sink throws at once, and lets the error out', () => {
    let calls = 0;
    const bus = createIntentBus({
      sink: () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return Promise.resolve(true);
      },
    });
    expect(() => bus.submit(tapOf('continue'))).toThrow('boom');
    expect(bus.submit(tapOf('continue')).ok).toBe(true);
  });

  it('opens the door when the sink says nothing changed', async () => {
    const { bus, pending } = makeBus();
    bus.submit(tapOf('continue'));
    pending[0]?.settle(false);
    await flush();
    expect(bus.submit(tapOf('continue')).ok).toBe(true);
  });
});

describe('modality (`via`)', () => {
  it('labels a Tap with what the visitor used last, and touch until told otherwise', () => {
    const { bus, seen, pending } = makeBus();
    bus.submit(tapOf('continue'));
    expect(seen[0]?.via).toBe('touch');
    pending[0]?.settle();
    return flush().then(() => {
      bus.note('keyboard');
      bus.submit(tapOf('continue'));
      expect(seen[1]?.via).toBe('keyboard');
    });
  });

  it('never overwrites a `via` the Tap already carries', () => {
    const { bus, seen } = makeBus();
    bus.note('keyboard');
    bus.submit(tapOf('continue', { via: 'switch' }));
    expect(seen[0]?.via).toBe('switch');
  });

  it('does not change the Tap in any other way', () => {
    const { bus, seen } = makeBus();
    const tap = tapOf('choose', { values: { room: 'r2' }, arg: 'group' });
    bus.submit(tap);
    expect(seen[0]).toEqual({ ...tap, via: 'touch' });
    expect(tap.via).toBeUndefined(); // the caller's object is not mutated
  });
});

describe('emit', () => {
  it.each([
    ['activate', { kind: 'activate' }, 'continue'],
    ['back', { kind: 'back' }, 'back'],
    ['more', { kind: 'more' }, 'next'],
    ['choose 2', { kind: 'choose', n: 2 }, 'choose'],
  ] as const)('%s presses the right control and the Tap carries the modality of the intent', (_n, intent, action) => {
    const { bus, seen } = makeBus();
    bus.note('touch');
    expect(bus.emit(intent, 'voice')).toEqual({ ok: true, tap: true });
    expect(seen[0]?.action).toBe(`$flow.${action}`);
    expect(seen[0]?.via).toBe('voice');
  });

  it('puts the previous modality back after the press', async () => {
    const { bus, seen, pending } = makeBus();
    bus.note('keyboard');
    bus.emit({ kind: 'activate' }, 'head');
    pending[0]?.settle();
    await flush();
    bus.submit(tapOf('continue'));
    expect(seen[1]?.via).toBe('keyboard');
  });

  it('choose picks the right option', () => {
    const { bus, seen } = makeBus();
    bus.emit({ kind: 'choose', n: 3 }, 'voice');
    expect(seen[0]?.values).toEqual({ room: 'r3' });
  });

  it.each([0, -1, 1.5, Number.NaN, 4])('choose %s has no target and presses nothing', (n) => {
    const { bus, seen } = makeBus();
    expect(bus.emit({ kind: 'choose', n }, 'voice')).toEqual({ ok: false, reason: 'no-target' });
    expect(seen).toHaveLength(0);
  });

  it('with no Targets at all every press intent has no target', () => {
    const { sink } = manualSink();
    const bus = createIntentBus({ sink });
    expect(bus.emit({ kind: 'activate' }, 'switch')).toEqual({ ok: false, reason: 'no-target' });
  });

  it('reports busy and stale instead of pretending the press worked', () => {
    let current = true;
    const { bus } = makeBus({ fresh: () => current });
    expect(bus.emit({ kind: 'activate' }, 'voice')).toEqual({ ok: true, tap: true });
    expect(bus.emit({ kind: 'back' }, 'voice')).toEqual({ ok: false, reason: 'busy' });
    current = false;
    expect(bus.emit({ kind: 'back' }, 'voice')).toEqual({ ok: false, reason: 'stale' });
  });

  it('a press that makes no Tap (a radio only selected, a disabled button) is ok with tap false', () => {
    const { sink } = manualSink();
    const bus = createIntentBus({ sink, targets: { activate: () => () => undefined, back: () => undefined, more: () => undefined, choice: () => undefined } });
    expect(bus.emit({ kind: 'activate' }, 'switch')).toEqual({ ok: true, tap: false });
  });

  it('sends cursor, help, repeat, pause and say to `other`, never to the sink', () => {
    const got: Array<[OtherIntent, InputModality]> = [];
    const { bus, seen } = makeBus({ other: (i, via) => void got.push([i, via]) });
    const intents: OtherIntent[] = [{ kind: 'next' }, { kind: 'previous' }, { kind: 'repeat' }, { kind: 'help' }, { kind: 'pause' }, { kind: 'say', text: 'is there parking' }];
    for (const i of intents) expect(bus.emit(i, 'voice')).toEqual({ ok: true, tap: false });
    expect(got.map(([i]) => i)).toEqual(intents);
    expect(got.every(([, via]) => via === 'voice')).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('says so when nobody handles an intent that is not a press', () => {
    const { bus } = makeBus();
    expect(bus.emit({ kind: 'say', text: 'hello' }, 'voice')).toEqual({ ok: false, reason: 'unsupported' });
    expect(bus.emit({ kind: 'pause' }, 'switch')).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('does not touch the door for intents that are not a press', () => {
    const { bus, seen } = makeBus({ other: () => undefined });
    bus.submit(tapOf('book_room')); // a Tap is being answered
    expect(bus.emit({ kind: 'pause' }, 'voice')).toEqual({ ok: true, tap: false });
    expect(seen).toHaveLength(1);
  });
});
