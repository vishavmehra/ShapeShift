// The head pointer on the shell's extension hooks (shell/ext/head.ts): a control in the footer, and OFF. Nothing is fetched,
// asked of the browser or opened until the visitor taps the control twice; stopping the site releases the camera.
import { describe, expect, it, vi } from 'vitest';
import type { HeadChunk } from '../../../src/input/controls/head-controller';
import { defineSsHeadControl } from '../../../src/input/controls/ss-head-control';
import { headExtension } from '../../../src/shell/ext/head';
import type { ScreenShown } from '../../../src/shell/extensions';
import { ctxFor } from './ext-fixtures';

// The element's class extends HTMLElement, which a test with no DOM does not have: the extension only needs it defined.
vi.mock('../../../src/input/controls/ss-head-control', () => ({ defineSsHeadControl: vi.fn() }));

function fake() {
  const el = {
    copy: undefined as ((key: string) => string | undefined) | undefined,
    flags: undefined as unknown,
    controller: undefined as undefined | { ui(): { phase: string }; act(action: string): void },
    updated: 0,
    removed: 0,
    update: () => void (el.updated += 1),
    remove: () => void (el.removed += 1),
  };
  return el;
}
const shown = (): ScreenShown => ({ step: 'dates', mode: 'large-simple', locale: 'en-IN', root: {} as never, plan: {} as never, source: {} as never });

function boot(o: { block?: string; gain?: number; start?: () => Promise<unknown> } = {}) {
  const el = fake();
  const calls = { loads: 0, created: 0, started: 0, stopped: 0, enabled: [] as boolean[], block: [] as Array<string | undefined>, gain: [] as Array<number | undefined> };
  const chunk: HeadChunk = {
    HEAD_DOWNLOAD_MB: 4,
    createHead: (options) => {
      calls.created += 1;
      calls.enabled.push(options.enabled);
      calls.block.push(options.block);
      calls.gain.push(options.gain);
      return { start: async () => (calls.started++, o.start?.(), { ok: true }), stop: () => void (calls.stopped += 1), pause: () => undefined, resume: async () => true, recalibrate: () => undefined, status: () => 'off' } as never;
    },
  };
  const ext = headExtension({
    load: async () => (calls.loads++, chunk),
    makeControl: () => el as never,
    ...(o.block === undefined ? {} : { block: o.block }),
    ...(o.gain === undefined ? {} : { gain: o.gain }),
  });
  const { ctx } = ctxFor();
  const stop = ext.onBoot?.(ctx);
  return { el, ext, calls, stop: typeof stop === 'function' ? stop : () => undefined };
}

describe('the head pointer on the shell hooks', () => {
  it('boot puts the control in the footer, off: nothing fetched, no pointer made, no camera asked for', () => {
    const { el, ext, calls } = boot();
    expect(ext.footerControls?.()).toEqual([el]);
    expect(el.controller?.ui()).toMatchObject({ phase: 'idle' });
    expect(calls).toMatchObject({ loads: 0, created: 0, started: 0 });
    expect(el.copy?.('input.head.start')).toBe('en-IN:input.head.start');
  });

  it('it takes two taps, and only the second starts the camera: open fetches the small script, begin starts', async () => {
    const { el, calls } = boot();
    el.controller?.act('open');
    await vi.waitFor(() => expect(el.controller?.ui().phase).toBe('consent'));
    expect(calls).toMatchObject({ loads: 1, created: 1, started: 0 }); // the consent line is on screen; the camera is not
    el.controller?.act('begin');
    await vi.waitFor(() => expect(calls.started).toBe(1));
    expect(calls.enabled).toEqual([true]); // asked for by the visitor, not by a build-time default
  });

  it('"Not now" leaves everything closed', async () => {
    const { el, calls } = boot();
    el.controller?.act('open');
    await vi.waitFor(() => expect(el.controller?.ui().phase).toBe('consent'));
    el.controller?.act('cancel');
    expect(el.controller?.ui().phase).toBe('idle');
    expect(calls.started).toBe(0);
  });

  it('the block selector and the gain reach the pointer; absent ones are not invented', async () => {
    const some = boot({ block: '[data-ss-write]', gain: 1.4 });
    some.el.controller?.act('open');
    await vi.waitFor(() => expect(some.calls.created).toBe(1));
    expect(some.calls.block).toEqual(['[data-ss-write]']);
    expect(some.calls.gain).toEqual([1.4]);
    const none = boot();
    none.el.controller?.act('open');
    await vi.waitFor(() => expect(none.calls.created).toBe(1));
    expect(none.calls.block).toEqual([undefined]);
    expect(none.calls.gain).toEqual([undefined]);
  });

  it('a screen sets the words again (the control repaints); the controller\'s changes repaint it', async () => {
    const { el, ext } = boot();
    const before = el.copy;
    ext.onScreen?.(shown());
    expect(el.copy).toBe(before);
    const updated = el.updated;
    el.controller?.act('open');
    await vi.waitFor(() => expect(el.updated).toBeGreaterThan(updated));
  });

  it('stopping the site releases the pointer and takes the control away; stopping when it was never on is harmless', async () => {
    const never = boot();
    never.stop();
    expect(never.el.removed).toBe(1);
    expect(never.calls.stopped).toBe(0);
    expect(never.ext.footerControls?.()).toEqual([]);

    const on = boot();
    on.el.controller?.act('open');
    await vi.waitFor(() => expect(on.el.controller?.ui().phase).toBe('consent'));
    on.stop();
    expect(on.calls.stopped).toBe(1);
    expect(on.el.removed).toBe(1);
  });

  it('with no control handed in, it defines <ss-head-control> and makes one', () => {
    const el = fake();
    const created: string[] = [];
    const ext = headExtension({ load: async () => ({}) as HeadChunk });
    const { ctx } = ctxFor();
    (ctx.root as unknown as { ownerDocument: unknown }).ownerDocument = { createElement: (tag: string) => (created.push(tag), el) };
    ext.onBoot?.(ctx);
    expect(defineSsHeadControl).toHaveBeenCalled();
    expect(created).toEqual(['ss-head-control']);
    expect(ext.footerControls?.()).toEqual([el]);
  });

  it('given flags are handed to the control', () => {
    const el = fake();
    const flags = { 'ss.head': false } as never;
    const ext = headExtension({ load: async () => ({}) as HeadChunk, flags, makeControl: () => el as never });
    ext.onBoot?.(ctxFor().ctx);
    expect(el.flags).toBe(flags);
  });
});
