// Sample maths: pure, so these are plain examples plus two properties that matter for speech.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { concat, resample, rms } from '../../../src/input/voice/audio';

const tone = (hz: number, rate: number, seconds: number): Float32Array =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
const crossings = (s: Float32Array): number => s.reduce((n, v, i) => (i > 0 && (s[i - 1] ?? 0) < 0 !== v < 0 ? n + 1 : n), 0);

describe('concat', () => {
  it('joins chunks in order', () => {
    expect(Array.from(concat([Float32Array.of(1, 2), Float32Array.of(), Float32Array.of(3)]))).toEqual([1, 2, 3]);
    expect(concat([]).length).toBe(0);
  });
});

describe('resample', () => {
  it('equal rates give a copy, not the same buffer', () => {
    const a = Float32Array.of(1, 2, 3);
    const b = resample(a, 16000, 16000);
    expect(Array.from(b)).toEqual([1, 2, 3]);
    expect(b).not.toBe(a);
  });

  it('48 kHz to 16 kHz takes a third of the samples and averages them', () => {
    expect(Array.from(resample(Float32Array.of(3, 3, 3, 6, 6, 6), 48000, 16000))).toEqual([3, 6]);
  });

  it('44.1 kHz to 16 kHz keeps the length in proportion', () => {
    expect(resample(new Float32Array(44100), 44100, 16000).length).toBe(16000);
  });

  it('8 kHz to 16 kHz interpolates between neighbours', () => {
    expect(Array.from(resample(Float32Array.of(0, 1), 8000, 16000))).toEqual([0, 0.5, 1, 1]);
  });

  it('a 440 Hz tone is still 440 Hz afterwards', () => {
    const out = resample(tone(440, 48000, 1), 48000, 16000);
    expect(out.length).toBe(16000);
    expect(Math.abs(crossings(out) - 880)).toBeLessThanOrEqual(2); // two crossings per cycle
  });

  it('a steady level (any rate pair) stays the same level', () => {
    fc.assert(
      fc.property(fc.constantFrom(8000, 16000, 22050, 44100, 48000), fc.double({ min: -1, max: 1, noNaN: true }), (rate, level) => {
        const out = resample(new Float32Array(rate / 10).fill(level), rate, 16000);
        return out.every((v) => Math.abs(v - Math.fround(level)) < 1e-6);
      }),
    );
  });

  it('refuses a rate that is not a positive number: nothing out, no crash', () => {
    expect(resample(Float32Array.of(1, 2), 0, 16000).length).toBe(0);
    expect(resample(Float32Array.of(1, 2), 48000, Number.NaN).length).toBe(0);
  });
});

describe('rms', () => {
  it('is 0 for silence and for nothing, and about 0.707 for a full-scale sine', () => {
    expect(rms(new Float32Array(100))).toBe(0);
    expect(rms(new Float32Array(0))).toBe(0);
    expect(rms(tone(440, 16000, 1))).toBeCloseTo(Math.SQRT1_2, 2);
  });
});
