// The low-memory warning (T-540; performance.md 9B: on a device reporting `deviceMemory` at or under the limit, voice and head show a warning
// BEFORE their code and model load, and nothing is fetched until the visitor goes on). The limit is a threshold the caller passes in; a
// browser that reports no memory is never warned. The control's own wiring is proven in the browser (tests/voice/low-memory.pw.ts).
import { describe, expect, it, vi } from 'vitest';
import { isLowMemory, readDeviceMemory } from '../../../src/input/controls/device-memory';
import { createHeadController, type HeadChunk } from '../../../src/input/controls/head-controller';
import { headView } from '../../../src/input/controls/head-view';
import { voiceView } from '../../../src/input/controls/voice-view';
import { copy, keyExists } from './copy-fixture';

describe('isLowMemory', () => {
  it.each([
    [2, 2, true], // at the limit
    [1, 2, true],
    [0.5, 2, true],
    [4, 2, false],
    [8, 2, false],
  ])('a reading of %s GB against a limit of %s GB is %s', (reading, limit, low) => {
    expect(isLowMemory(reading, limit)).toBe(low);
  });

  it('never warns where the browser reports nothing, something odd, or no limit was given', () => {
    for (const reading of [undefined, null, 'low', Number.NaN, Number.POSITIVE_INFINITY, 0, -1, {}]) expect(isLowMemory(reading, 2), String(reading)).toBe(false);
    expect(isLowMemory(1, undefined)).toBe(false);
  });

  it('reads the number from a navigator-like object, and nothing else', () => {
    expect(readDeviceMemory({ deviceMemory: 2 })).toBe(2);
    expect(readDeviceMemory({})).toBeUndefined();
    expect(readDeviceMemory({ deviceMemory: '2' })).toBeUndefined();
    expect(readDeviceMemory(undefined)).toBeUndefined();
    expect(readDeviceMemory(null)).toBeUndefined();
  });
});

describe('the warning views', () => {
  it('voice: the warning is a status line with two buttons, none of which loads or talks, and its words exist', () => {
    const v = voiceView({ status: 'low-memory', progress: undefined, sizeMb: undefined, message: undefined });
    expect(v.status?.key).toBe('input.voice.status.low_memory');
    expect(v.buttons.map((b) => b.action)).toEqual(['proceed', 'dismiss']);
    expect(v.resting).toBeUndefined(); // a warning is news: it is read, once the visitor has pressed the button that led to it
    for (const key of [v.status?.key ?? '', ...v.buttons.map((b) => b.label)]) expect(keyExists(key), key).toBe(true);
    expect(copy('input.voice.status.low_memory')).toMatch(/little memory/);
  });

  it('head: the warning is the status line, with "go on" and "not now"; nothing to open or begin yet', () => {
    const v = headView({ phase: 'memory', status: 'off', sizeMb: undefined });
    expect(v.status?.key).toBe('input.head.memory');
    expect(v.buttons.map((b) => b.action)).toEqual(['proceed', 'cancel']);
    for (const key of [v.status?.key ?? '', ...v.buttons.map((b) => b.label)]) expect(keyExists(key), key).toBe(true);
    expect(copy('input.head.memory')).toMatch(/little memory/);
  });
});

describe('the head controller on a low-memory device', () => {
  const chunk: HeadChunk = {
    HEAD_DOWNLOAD_MB: 4,
    createHead: () => ({ start: async () => ({ ok: true }), stop: () => undefined, pause: () => undefined, resume: async () => true, recalibrate: () => undefined, status: () => 'off' }) as never,
  };
  const make = (lowMemory: boolean) => {
    const loads = { n: 0 };
    const controller = createHeadController({
      load: async () => (loads.n++, chunk),
      bus: { note: () => undefined },
      onChange: () => undefined,
      ...(lowMemory ? { lowMemory } : {}),
    });
    return { controller, loads };
  };

  it('the first tap shows the warning and fetches nothing', () => {
    const { controller, loads } = make(true);
    controller.act('open');
    expect(controller.ui().phase).toBe('memory');
    expect(loads.n).toBe(0);
  });

  it('"not now" goes back to off and fetches nothing; "go on" fetches the small script and shows the consent line', async () => {
    const a = make(true);
    a.controller.act('open');
    a.controller.act('cancel');
    expect(a.controller.ui().phase).toBe('idle');
    expect(a.loads.n).toBe(0);
    const b = make(true);
    b.controller.act('open');
    b.controller.act('proceed');
    await vi.waitFor(() => expect(b.controller.ui().phase).toBe('consent'));
    expect(b.loads.n).toBe(1);
  });

  it('the warning is shown once: after "go on" a later open does not ask again', async () => {
    const { controller, loads } = make(true);
    controller.act('open');
    controller.act('proceed');
    await vi.waitFor(() => expect(controller.ui().phase).toBe('consent'));
    controller.act('cancel');
    controller.act('open');
    await vi.waitFor(() => expect(controller.ui().phase).toBe('consent'));
    expect(loads.n).toBe(1); // the chunk is kept
  });

  it('"go on" does nothing unless the warning is showing', () => {
    const { controller, loads } = make(true);
    controller.act('proceed');
    expect(controller.ui().phase).toBe('idle');
    expect(loads.n).toBe(0);
  });

  it('on a device with enough memory the first tap goes straight to the script', async () => {
    const { controller, loads } = make(false);
    controller.act('open');
    await vi.waitFor(() => expect(controller.ui().phase).toBe('consent'));
    expect(loads.n).toBe(1);
  });
});
