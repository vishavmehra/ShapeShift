// Voice on the shell's extension hooks (shell/ext/voice.ts): a control in the footer, nothing loaded or asked until the visitor
// taps it, the screen change reaches it, and a press that leads to a write or an irreversible step is marked as one.
import { describe, expect, it, vi } from 'vitest';
import type { VoicePort } from '../../../src/input/controls/voice-view';
import type { Commit } from '../../../src/input/voice/types';
import { defineSsVoiceControl } from '../../../src/input/controls/ss-voice-control';
import { commitOfStep, voiceExtension, type VoiceChunkOptions } from '../../../src/shell/ext/voice';
import type { ScreenShown } from '../../../src/shell/extensions';
import { speechOf } from '../../../src/shell/speech-extension';
import { ctxFor, GRAPH } from './ext-fixtures';

vi.mock('../../../src/shell/speech-extension', () => ({ speechOf: vi.fn(() => null) }));
// The element's class extends HTMLElement, which a test with no DOM does not have: the extension only needs it defined.
vi.mock('../../../src/input/controls/ss-voice-control', () => ({ defineSsVoiceControl: vi.fn() }));

type Fake = ReturnType<typeof fake>;
function fake() {
  const el = {
    copy: undefined as ((key: string) => string | undefined) | undefined,
    flags: undefined as unknown,
    load: undefined as (() => Promise<VoicePort>) | undefined,
    port: undefined as { off(): void } | undefined,
    changed: 0,
    removed: 0,
    copySets: 0,
    screenChanged() {
      el.changed += 1;
    },
    remove() {
      el.removed += 1;
    },
  };
  return el;
}
const shown = (step: string): ScreenShown => ({ step, mode: 'large-simple', locale: 'en-IN', root: {} as never, plan: {} as never, source: {} as never });
const button = (action: string): Element => ({ getAttribute: (name: string) => (name === 'data-ss-action' ? action : null) }) as unknown as Element;

function boot(o: { locale?: () => string; load?: () => Promise<{ createVoice(o: VoiceChunkOptions): VoicePort }> } = {}) {
  const el: Fake = fake();
  const made: VoiceChunkOptions[] = [];
  const port = { off: () => undefined } as unknown as VoicePort;
  const load = o.load ?? (async () => ({ createVoice: (options: VoiceChunkOptions) => (made.push(options), port) }));
  const loads = { n: 0 };
  const ext = voiceExtension({ load: () => (loads.n++, load()), makeControl: () => el as never });
  const { ctx, root, bus } = ctxFor(o.locale === undefined ? {} : { locale: o.locale });
  const stop = ext.onBoot?.(ctx);
  return { el, ext, made, loads, root, bus, port, stop: typeof stop === 'function' ? stop : () => undefined };
}

describe('voice on the shell hooks', () => {
  it('boot puts the control in the footer and loads nothing: voice is off until the visitor taps it', () => {
    const { el, ext, loads, made } = boot();
    expect(ext.footerControls?.()).toEqual([el]);
    expect(loads.n).toBe(0);
    expect(made).toEqual([]);
    expect(el.load).toBeTypeOf('function'); // the control calls it on the tap, not before
    expect(el.flags).toBeUndefined(); // no flags given: the control's own defaults stand
  });

  it('the words come from the shell\'s copy in the language now shown, and are looked up again on each screen', () => {
    let locale = 'en-IN';
    const { el, ext } = boot({ locale: () => locale });
    expect(el.copy?.('input.voice.start')).toBe('en-IN:input.voice.start');
    locale = 'hi-IN';
    expect(el.copy?.('input.voice.start')).toBe('hi-IN:input.voice.start'); // read at call time, so a mode switch is followed
    const before = el.copy;
    ext.onScreen?.(shown('dates'));
    expect(el.copy).toBe(before); // the same lookup, set again so the control repaints
  });

  it('the tap loads the chunk with the page\'s root and bus, the shell\'s words, and speaking = our own speech is playing', async () => {
    const { el, made, loads, root, bus } = boot();
    await el.load?.();
    expect(loads.n).toBe(1);
    const options = made[0] as VoiceChunkOptions;
    expect(options.root).toBe(root);
    expect(options.bus).toBe(bus);
    expect(options.copy('input.voice.start')).toBe('en-IN:input.voice.start');
    expect(options.speaking()).toBe(false);
    vi.mocked(speechOf).mockReturnValueOnce({ state: { speaking: true } } as never);
    expect(options.speaking()).toBe(true);
    vi.mocked(speechOf).mockReturnValueOnce({ state: { speaking: false } } as never);
    expect(options.speaking()).toBe(false);
  });

  it('a chunk that cannot be had rejects from load (the control then says so in words); the page keeps working', async () => {
    const { el, ext } = boot({ load: () => Promise.reject(new Error('offline')) });
    await expect(el.load?.()).rejects.toThrow('offline');
    expect(() => ext.onScreen?.(shown('dates'))).not.toThrow();
  });

  it('a new screen reaches the control twice: when it starts and when it is shown, so a half-heard utterance is dropped', () => {
    const { el, ext } = boot();
    ext.onScreenStart?.();
    expect(el.changed).toBe(1);
    ext.onScreen?.(shown('dates'));
    expect(el.changed).toBe(2);
  });

  it('commitOf marks only the forward button, by what its press leads to in the flow, and follows the screen', async () => {
    const { el, ext, made } = boot();
    await el.load?.();
    const commitOf = (made[0] as VoiceChunkOptions).commitOf;
    const at = (step: string): Array<Commit | undefined> => (ext.onScreen?.(shown(step)), [commitOf(button('next')), commitOf(button('back'))]);
    expect(at('dates')).toEqual([undefined, undefined]);
    expect(at('rooms')).toEqual(['write', undefined]);
    expect(at('hold')).toEqual(['write', undefined]);
    expect(at('review')).toEqual(['irreversible', undefined]);
    expect(at('book')).toEqual(['irreversible', undefined]);
    expect(at('done')).toEqual([undefined, undefined]);
  });

  it('stopping turns voice off, takes the control away and forgets the screen', async () => {
    const { el, ext, stop } = boot();
    el.port = { off: vi.fn() };
    stop();
    expect((el.port as { off: ReturnType<typeof vi.fn> }).off).toHaveBeenCalledTimes(1);
    expect(el.removed).toBe(1);
    expect(ext.footerControls?.()).toEqual([]);
    ext.onScreen?.(shown('dates'));
    expect(el.changed).toBe(0); // a screen after stop reaches nobody
  });

  it('with no control handed in, it defines <ss-voice-control> and makes one', () => {
    const el = fake();
    const created: string[] = [];
    const ext = voiceExtension({ load: async () => ({ createVoice: () => ({}) as VoicePort }) });
    const { ctx } = ctxFor();
    (ctx.root as unknown as { ownerDocument: unknown }).ownerDocument = { createElement: (tag: string) => (created.push(tag), el) };
    ext.onBoot?.(ctx);
    expect(defineSsVoiceControl).toHaveBeenCalled();
    expect(created).toEqual(['ss-voice-control']);
    expect(ext.footerControls?.()).toEqual([el]);
  });

  it('offers what the flags say: given flags are handed to the control', () => {
    const el = fake();
    const flags = { 'ss.voice': false } as never;
    const ext = voiceExtension({ load: async () => ({ createVoice: () => ({}) as VoicePort }), flags, makeControl: () => el as never });
    ext.onBoot?.(ctxFor().ctx);
    expect(el.flags).toBe(flags);
  });
});

describe('commitOfStep: what a press of the forward button leads to', () => {
  it.each([
    ['dates', undefined],
    ['rooms', 'write'],
    ['hold', 'write'],
    ['review', 'irreversible'],
    ['book', 'irreversible'],
    ['done', undefined],
    ['no-such-step', undefined],
    [undefined, undefined],
  ] as const)('%s -> %s', (step, expected) => {
    expect(commitOfStep(GRAPH, step)).toBe(expected);
  });
});
