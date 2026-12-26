// A model file that fails its hash check turns the feature off AND is logged as ss.fallback{tier:"model-integrity"}
// (models.md section 6; the loaders already refuse the bytes). This is the log half: the input extensions hand their loaders
// an `onRefused`, and it reaches the shell's `noteFallback` with the tier and nothing else (R6: no file name, URL or hash).
import { describe, expect, it, vi } from 'vitest';
import type { HeadChunk } from '../../../src/input/controls/head-controller';
import type { VoicePort } from '../../../src/input/controls/voice-view';
import { headExtension } from '../../../src/shell/ext/head';
import { MODEL_INTEGRITY_NOTE, refusedHandler, type ModelIntegrityNote, type RefusedContext } from '../../../src/shell/ext/refused';
import { voiceExtension, type VoiceChunkOptions } from '../../../src/shell/ext/voice';
import { ctxFor } from './ext-fixtures';

vi.mock('../../../src/shell/speech-extension', () => ({ speechOf: vi.fn(() => null) }));
vi.mock('../../../src/input/controls/ss-voice-control', () => ({ defineSsVoiceControl: vi.fn() }));
vi.mock('../../../src/input/controls/ss-head-control', () => ({ defineSsHeadControl: vi.fn() }));

/** A boot context that records every fallback note (what start.ts will pass as `noteFallback`, from `spans.note('ss.fallback', ...)`). */
function noting(): { ctx: RefusedContext; notes: unknown[] } {
  const notes: unknown[] = [];
  const { ctx } = ctxFor();
  return { ctx: { ...ctx, noteFallback: (attrs: ModelIntegrityNote) => void notes.push(attrs) }, notes };
}

describe('the note', () => {
  it('is the tier and nothing else, and cannot be changed', () => {
    expect(MODEL_INTEGRITY_NOTE).toEqual({ tier: 'model-integrity' });
    expect(Object.keys(MODEL_INTEGRITY_NOTE)).toEqual(['tier']);
    expect(Object.isFrozen(MODEL_INTEGRITY_NOTE)).toBe(true);
  });

  it('refusedHandler calls the page\'s own callback, then the shell\'s note, each with no file detail', () => {
    const order: string[] = [];
    const own = vi.fn((...args: unknown[]) => void order.push(`own${args.length}`));
    const note = vi.fn((attrs: ModelIntegrityNote) => void order.push(`note:${JSON.stringify(attrs)}`));
    refusedHandler({ noteFallback: note }, own)();
    expect(order).toEqual(['own0', 'note:{"tier":"model-integrity"}']);
  });

  it('works with only one of the two, or neither', () => {
    const note = vi.fn();
    refusedHandler({ noteFallback: note })();
    expect(note).toHaveBeenCalledTimes(1);
    const own = vi.fn();
    refusedHandler({}, own)();
    expect(own).toHaveBeenCalledTimes(1);
    expect(() => refusedHandler({})()).not.toThrow(); // a shell that does not pass noteFallback yet: nothing to call
  });

  it('a callback that throws does not stop the other and is not rethrown', () => {
    const note = vi.fn();
    expect(() =>
      refusedHandler({ noteFallback: note }, () => {
        throw new Error('own');
      })(),
    ).not.toThrow();
    expect(note).toHaveBeenCalledTimes(1);
    expect(() =>
      refusedHandler(
        {
          noteFallback: () => {
            throw new Error('note');
          },
        },
        vi.fn(),
      )(),
    ).not.toThrow();
  });
});

describe('the voice extension', () => {
  function boot(own?: () => void) {
    const { ctx, notes } = noting();
    const made: VoiceChunkOptions[] = [];
    const el = { copy: undefined, flags: undefined, load: undefined as (() => Promise<VoicePort>) | undefined, port: undefined, remove: () => undefined, screenChanged: () => undefined };
    const port = { off: () => undefined } as unknown as VoicePort;
    const ext = voiceExtension({ load: async () => ({ createVoice: (o: VoiceChunkOptions) => (made.push(o), port) }), makeControl: () => el as never, ...(own === undefined ? {} : { onRefused: own }) });
    ext.onBoot?.(ctx);
    return { el, made, notes };
  }

  it('hands the chunk an onRefused that notes ss.fallback{tier:"model-integrity"} once per call, and nothing else', async () => {
    const { el, made, notes } = boot();
    await el.load?.();
    const options = made[0] as VoiceChunkOptions;
    expect(notes).toEqual([]); // nothing is noted until a file is refused
    options.onRefused();
    expect(notes).toEqual([{ tier: 'model-integrity' }]);
  });

  it('also calls the page\'s own onRefused', async () => {
    const own = vi.fn();
    const { el, made } = boot(own);
    await el.load?.();
    (made[0] as VoiceChunkOptions).onRefused();
    expect(own).toHaveBeenCalledTimes(1);
  });
});

describe('the head extension', () => {
  function boot(own?: () => void) {
    const { ctx, notes } = noting();
    const created: Array<{ onRefused?: () => void }> = [];
    const el = {
      copy: undefined,
      flags: undefined,
      controller: undefined as undefined | { act(action: string): void },
      update: () => undefined,
      remove: () => undefined,
    };
    const chunk: HeadChunk = {
      HEAD_DOWNLOAD_MB: 4,
      createHead: (options) => (created.push(options), { start: async () => ({ ok: true }), stop: () => undefined, pause: () => undefined, resume: async () => true, recalibrate: () => undefined, status: () => 'off' } as never),
    };
    const ext = headExtension({ load: async () => chunk, makeControl: () => el as never, ...(own === undefined ? {} : { onRefused: own }) });
    ext.onBoot?.(ctx);
    return { el, created, notes };
  }

  it('hands the pointer an onRefused that notes the tier only, after the first tap makes it', async () => {
    const { el, created, notes } = boot();
    el.controller?.act('open');
    await vi.waitFor(() => expect(created).toHaveLength(1));
    created[0]?.onRefused?.();
    expect(notes).toEqual([{ tier: 'model-integrity' }]);
  });

  it('also calls the page\'s own onRefused', async () => {
    const own = vi.fn();
    const { el, created } = boot(own);
    el.controller?.act('open');
    await vi.waitFor(() => expect(created).toHaveLength(1));
    created[0]?.onRefused?.();
    expect(own).toHaveBeenCalledTimes(1);
  });
});
