// The pinned manifest: anything that is not exactly right is refused whole, and a URL on another
// origin is refused before anything could be fetched.
import { describe, expect, it } from 'vitest';
import { readManifest, sameOrigin } from '../../../src/input/voice/moonshine-manifest';
import { ORIGIN, pinned } from './moonshine-fixtures';

interface File {
  url: string;
  sha256: string;
  bytes: number;
}
interface Doc {
  v: number;
  model: string | undefined;
  files: { encoder: File; decoder: File; tokenizer: File };
  tokens: { sos: number; eos: number } | undefined;
  decoder: { heads: number; headDim: number };
  sampleRate: number;
}
const base = async (): Promise<Doc> => (await pinned()).manifest as Doc;
const withFile = (m: Doc, which: keyof Doc['files'], change: Partial<File>): Doc => ({ ...m, files: { ...m.files, [which]: { ...m.files[which], ...change } } });

describe('sameOrigin', () => {
  it.each([
    ['/models/a.onnx', true],
    ['models/a.onnx', true],
    [`${ORIGIN}/models/a.onnx`, true],
    ['https://cdn.example/a.onnx', false],
    ['https://models.hotel.example/a.onnx', false],
    ['http://hotel.example/a.onnx', false],
    ['//cdn.example/a.onnx', false],
    ['data:text/plain,hi', false],
  ])('%s is %s', (url, ok) => expect(sameOrigin(url, ORIGIN)).toBe(ok));
  it('a page origin that is not a URL accepts nothing', () => expect(sameOrigin('/a', 'not a url')).toBe(false));
});

describe('readManifest', () => {
  it('accepts the pinned shape and returns it typed', async () => {
    const m = readManifest((await pinned()).manifest, ORIGIN);
    expect(m?.model).toBe('moonshine-tiny');
    expect(m?.files.encoder.url).toBe('/models/enc.onnx');
    expect(m?.tokens).toEqual({ sos: 1, eos: 2 });
    expect(m?.sampleRate).toBe(16000);
  });

  it.each<[string, (m: Doc) => unknown]>([
    ['a cross-origin encoder', (m) => withFile(m, 'encoder', { url: 'https://cdn.example/enc.onnx' })],
    ['a cross-origin tokenizer', (m) => withFile(m, 'tokenizer', { url: '//cdn.example/tok.json' })],
    ['an upper-case hash', (m) => withFile(m, 'decoder', { sha256: 'A'.repeat(64) })],
    ['a short hash', (m) => withFile(m, 'encoder', { sha256: 'abc' })],
    ['a zero size', (m) => withFile(m, 'encoder', { bytes: 0 })],
    ['a fractional size', (m) => withFile(m, 'encoder', { bytes: 1.5 })],
    ['a missing file', (m) => ({ ...m, files: { encoder: m.files.encoder, decoder: m.files.decoder } })],
    ['a wrong version', (m) => ({ ...m, v: 2 })],
    ['no model name', (m) => ({ ...m, model: undefined })],
    ['start and end the same', (m) => ({ ...m, tokens: { sos: 1, eos: 1 } })],
    ['no heads', (m) => ({ ...m, decoder: { heads: 0, headDim: 36 } })],
    ['a bad sample rate', (m) => ({ ...m, sampleRate: -16000 })],
    ['no tokens block', (m) => ({ ...m, tokens: undefined })],
  ])('refuses %s', async (_what, damage) => {
    expect(readManifest(damage(await base()), ORIGIN)).toBeUndefined();
  });

  it.each([null, undefined, 'x', 3, [], {}])('refuses %j', (raw) => expect(readManifest(raw, ORIGIN)).toBeUndefined());
});
