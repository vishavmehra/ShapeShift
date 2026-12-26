// Self-check for the generated head and voice fixtures under tests/fixtures (gaps T-556, T-546, T-547). A fixture that is wrong makes every
// test built on it wrong in the same direction, so each generator is checked on its own: shape, repeatability and size.
import { describe, expect, it } from 'vitest';
import { HEAD_FPS_TARGET, HEAD_MIN_FACE_WIDTH, VOICE_SILENCE_RMS } from '../../src/config/thresholds';
import { poseFromLandmarks } from '../../src/input/head/pose';
import { FRAME_MS, steady, sweep, tremor, withFaceLost } from '../../../../tests/fixtures/head/streams';
import { WAV_RATE_HZ, buzz, joined, silence, tone, wavBytes } from '../../../../tests/fixtures/voice/wav';

/** The cap on fixtures in the repository (assets.md A-15, gap T-547): both generators write nothing, so this bounds what a test may save. */
const FIXTURES_MAX_BYTES = 2 * 1024 * 1024;
const rms = (x: ArrayLike<number>): number => Math.sqrt(Array.from(x).reduce((s, v) => s + v * v, 0) / x.length);
const ascii = (b: Uint8Array, at: number): string => String.fromCharCode(...b.slice(at, at + 4));

describe('head landmark streams', () => {
  it('steady: frames at the head loop rate, each a full mesh whose pose is the nose given', () => {
    const frames = steady(10, { x: 0.2, y: -0.1 });
    expect(frames).toHaveLength(10);
    expect(FRAME_MS).toBeCloseTo(1000 / HEAD_FPS_TARGET, 9);
    frames.forEach((f, i) => {
      expect(f.t).toBeCloseTo(i * FRAME_MS, 9);
      expect(f.landmarks).toHaveLength(468);
      const pose = poseFromLandmarks(f.landmarks ?? []);
      expect(pose?.x).toBeCloseTo(0.2, 9);
      expect(pose?.y).toBeCloseTo(-0.1, 9);
    });
  });

  it('sweep: the pose moves evenly from one end to the other, both ends included', () => {
    const poses = sweep(11, { x: -0.5, y: 0 }, { x: 0.5, y: 0.25 }).map((f) => poseFromLandmarks(f.landmarks ?? []));
    expect(poses[0]?.x).toBeCloseTo(-0.5, 9);
    expect(poses[10]?.x).toBeCloseTo(0.5, 9);
    expect(poses[10]?.y).toBeCloseTo(0.25, 9);
    for (let i = 1; i < poses.length; i += 1) expect((poses[i]?.x ?? NaN) - (poses[i - 1]?.x ?? NaN)).toBeCloseTo(0.1, 9);
  });

  it('tremor: repeatable for one seed, different for another, and never further from the nose than the amplitude', () => {
    const a = tremor(40, { x: 0, y: 0 }, 0.02, 7);
    expect(tremor(40, { x: 0, y: 0 }, 0.02, 7)).toEqual(a);
    expect(tremor(40, { x: 0, y: 0 }, 0.02, 8)).not.toEqual(a);
    for (const f of a) {
      const pose = poseFromLandmarks(f.landmarks ?? []);
      expect(Math.abs(pose?.x ?? Infinity)).toBeLessThanOrEqual(0.02 + 1e-9);
      expect(Math.abs(pose?.y ?? Infinity)).toBeLessThanOrEqual(0.02 + 1e-9);
    }
  });

  it('withFaceLost: exactly the frames asked for have no face, and the clock is untouched', () => {
    const base = steady(20);
    const lost = withFaceLost(base, 5, 4);
    expect(lost.map((f) => f.landmarks === null)).toEqual(base.map((_, i) => i >= 5 && i < 9));
    expect(lost.map((f) => f.t)).toEqual(base.map((f) => f.t));
  });

  it('negative: a face narrower than the trust limit reads as no pose (the stream builder can make one)', () => {
    const far = steady(1, { x: 0, y: 0 }, HEAD_MIN_FACE_WIDTH / 2)[0];
    expect(poseFromLandmarks(far?.landmarks ?? [])).toBeNull();
  });
});

describe('voice clips as WAV bytes', () => {
  it('wavBytes writes a canonical 44-byte header: RIFF, WAVE, fmt PCM mono 16 bit at the model rate, data', () => {
    const bytes = wavBytes(tone(1000, 440));
    const v = new DataView(bytes.buffer);
    expect([ascii(bytes, 0), ascii(bytes, 8), ascii(bytes, 12), ascii(bytes, 36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint32(4, true)).toBe(bytes.length - 8);
    expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)]).toEqual([
      1, 1, WAV_RATE_HZ, WAV_RATE_HZ * 2, 2, 16,
    ]);
    expect(v.getUint32(40, true)).toBe(WAV_RATE_HZ * 2);
    expect(bytes.length).toBe(44 + WAV_RATE_HZ * 2);
  });

  it('clamps a sample outside -1..1 instead of wrapping it', () => {
    const v = new DataView(wavBytes([2, -2, 0.5]).buffer);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([32767, -32767, 16384]);
  });

  it('a 3 s buzz is 3 s long, above the silence floor, within full scale, and repeatable by seed', () => {
    const clip = buzz(3000);
    expect(clip).toHaveLength(3 * WAV_RATE_HZ);
    expect(rms(clip)).toBeGreaterThan(VOICE_SILENCE_RMS);
    expect(clip.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1);
    expect(buzz(3000, 1)).toEqual(clip);
    expect(buzz(3000, 2)).not.toEqual(clip);
  });

  it('negative: silence is below the silence floor (so a test of "no model run on a quiet mic" has a clip to use)', () => {
    expect(rms(silence(1000))).toBeLessThanOrEqual(VOICE_SILENCE_RMS);
    expect(rms(joined(silence(500), silence(500)))).toBe(0);
    expect(joined(silence(500), buzz(500))).toHaveLength(WAV_RATE_HZ);
  });

  it('the longest clip the voice path takes, as a file, stays under the 2 MB cap for fixtures', () => {
    expect(wavBytes(buzz(8000)).length).toBeLessThanOrEqual(FIXTURES_MAX_BYTES);
  });
});
