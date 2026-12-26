// The head pointer's two-step opt-in, with a fake chunk and a fake pointer: nothing is fetched until the first tap,
// no camera and no model until the second, everything is released by "turn off", and a failure shows as text.
import { describe, expect, it, vi } from 'vitest';
import { createHeadController, type HeadChunk } from '../../../src/input/controls/head-controller';
import type { HeadPointer, StartResult } from '../../../src/input/head/loop';
import type { HeadStatus } from '../../../src/input/head/types';

function rig(o: { loadFails?: boolean; start?: (report: (s: HeadStatus) => void) => Promise<StartResult> } = {}) {
  const calls: string[] = [];
  let report: (s: HeadStatus) => void = () => undefined;
  let created: { enabled: boolean; gain?: number; block?: string } | undefined;
  const pointer: HeadPointer = {
    start: async () => {
      calls.push('start');
      return o.start === undefined ? { ok: true } : o.start(report);
    },
    stop: () => {
      calls.push('stop');
      report('off');
    },
    pause: () => void calls.push('pause'),
    resume: async () => (calls.push('resume'), true),
    recalibrate: () => void calls.push('recalibrate'),
    status: () => 'off',
  };
  const chunk: HeadChunk = {
    HEAD_DOWNLOAD_MB: 17,
    createHead(opts) {
      created = { enabled: opts.enabled, ...(opts.gain === undefined ? {} : { gain: opts.gain }), ...(opts.block === undefined ? {} : { block: opts.block }) };
      report = opts.onStatus;
      calls.push('create');
      return pointer;
    },
  };
  const load = vi.fn(() => (o.loadFails === true ? Promise.reject(new Error('404')) : Promise.resolve(chunk)));
  const onChange = vi.fn();
  const port = createHeadController({ load, bus: { note: () => undefined }, onChange, gain: 3, block: '[data-ss-commit]' });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  return { port, load, calls, onChange, settle, report: (s: HeadStatus) => report(s), created: () => created };
}

describe('head pointer controller', () => {
  it('builds with nothing loaded, nothing created and nothing asked for', () => {
    const r = rig();
    expect(r.port.ui()).toEqual({ phase: 'idle', status: 'off', sizeMb: undefined });
    expect(r.load).not.toHaveBeenCalled();
    expect(r.calls).toEqual([]);
  });

  it('the first tap fetches the small script and shows the size; it starts no camera and no download', async () => {
    const r = rig();
    r.port.act('open');
    expect(r.port.ui().phase).toBe('fetching');
    await r.settle();
    expect(r.port.ui()).toEqual({ phase: 'consent', status: 'off', sizeMb: 17 });
    expect(r.calls).toEqual(['create']); // a pointer exists; start() was never called
    expect(r.created()).toEqual({ enabled: true, gain: 3, block: '[data-ss-commit]' });
  });

  it('the second tap starts it, and the pointer reports its own states', async () => {
    const r = rig({ start: async (report) => (report('loading'), report('calibrating'), { ok: true }) });
    r.port.act('open');
    await r.settle();
    r.port.act('begin');
    await r.settle();
    expect(r.calls).toEqual(['create', 'start']);
    expect(r.port.ui()).toMatchObject({ phase: 'on', status: 'calibrating' });
    r.report('tracking');
    expect(r.port.ui().status).toBe('tracking');
  });

  it('"begin" does nothing unless the consent step was shown', async () => {
    const r = rig();
    r.port.act('begin');
    r.port.act('pause');
    await r.settle();
    expect(r.calls).toEqual([]);
    expect(r.load).not.toHaveBeenCalled();
  });

  it('turn off releases the pointer and returns to the start; the chunk is not fetched again', async () => {
    const r = rig();
    r.port.act('open');
    await r.settle();
    r.port.act('begin');
    await r.settle();
    r.port.act('stop');
    expect(r.calls).toEqual(['create', 'start', 'stop']);
    expect(r.port.ui()).toEqual({ phase: 'idle', status: 'off', sizeMb: 17 });
    r.port.act('open');
    await r.settle();
    expect(r.load).toHaveBeenCalledTimes(1);
    expect(r.port.ui().phase).toBe('consent');
  });

  it('"not now" at the consent step stops cleanly and nothing was started', async () => {
    const r = rig();
    r.port.act('open');
    await r.settle();
    r.port.act('cancel');
    expect(r.port.ui().phase).toBe('idle');
    expect(r.calls).not.toContain('start');
  });

  it('pause, resume and set the centre again go to the pointer', async () => {
    const r = rig();
    r.port.act('open');
    await r.settle();
    r.port.act('begin');
    await r.settle();
    for (const a of ['pause', 'resume', 'recalibrate']) r.port.act(a);
    expect(r.calls.slice(-3)).toEqual(['pause', 'resume', 'recalibrate']);
  });

  it('a chunk that will not load is shown as unavailable, and a second tap tries again', async () => {
    const r = rig({ loadFails: true });
    r.port.act('open');
    await r.settle();
    expect(r.port.ui().phase).toBe('failed');
    r.port.act('open');
    await r.settle();
    expect(r.load).toHaveBeenCalledTimes(2);
  });

  it('a refused camera shows as denied and "download and start" tries again; a start that throws is unavailable', async () => {
    let first = true;
    const r = rig({ start: async (report) => (first ? ((first = false), report('loading'), report('denied'), { ok: false, reason: 'denied' }) : Promise.reject(new Error('boom'))) });
    r.port.act('open');
    await r.settle();
    r.port.act('begin');
    await r.settle();
    expect(r.port.ui()).toMatchObject({ phase: 'on', status: 'denied' });
    r.port.act('begin');
    await r.settle();
    expect(r.port.ui().status).toBe('unavailable');
  });

  it('every change tells the element to repaint', async () => {
    const r = rig();
    r.port.act('open');
    await r.settle();
    expect(r.onChange.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
