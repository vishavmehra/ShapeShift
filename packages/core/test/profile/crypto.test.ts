import { describe, expect, it } from 'vitest';
import { generateKey, open, seal } from '../../src/profile/crypto';

const subtle = globalThis.crypto.subtle;
const text = new TextEncoder().encode('{"v":1}');

describe('profile crypto', () => {
  it('seals and opens', async () => {
    const key = await generateKey(subtle);
    const sealed = await seal(subtle, key, text);
    expect(await open(subtle, key, sealed)).toEqual(text);
  });

  it('makes a key that cannot be exported', async () => {
    const key = await generateKey(subtle);
    expect(key.extractable).toBe(false);
    await expect(subtle.exportKey('raw', key)).rejects.toThrow();
  });

  it('uses a new iv every time and does not leak the plaintext', async () => {
    const key = await generateKey(subtle);
    const a = await seal(subtle, key, text);
    const b = await seal(subtle, key, text);
    expect(a.iv).not.toEqual(b.iv);
    expect(new Uint8Array(a.ct)).not.toEqual(new Uint8Array(b.ct));
    expect(new TextDecoder().decode(a.ct)).not.toContain('"v"');
  });

  it('returns null for a wrong key, a changed byte, a wrong iv size or a truncated blob', async () => {
    const key = await generateKey(subtle);
    const sealed = await seal(subtle, key, text);
    expect(await open(subtle, await generateKey(subtle), sealed)).toBeNull();
    const flipped = new Uint8Array(sealed.ct);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(await open(subtle, key, { iv: sealed.iv, ct: flipped.buffer })).toBeNull();
    expect(await open(subtle, key, { iv: new Uint8Array(4), ct: sealed.ct })).toBeNull();
    expect(await open(subtle, key, { iv: sealed.iv, ct: sealed.ct.slice(0, 5) })).toBeNull();
  });
});
