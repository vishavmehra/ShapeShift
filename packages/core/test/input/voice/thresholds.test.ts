// The numbers the voice matcher reads (config-and-thresholds §2, models §10B): the two documented
// ones, and the three proposed ones with their ranges and the rules that tie them together.
import { describe, expect, it } from 'vitest';
import { T, VOICE_ACCEPT, VOICE_ASK_MIN, VOICE_MARGIN, VOICE_MAX_CHARS, VOICE_TOKEN_WEIGHT, validateThresholds } from '../../../src/config/thresholds';
import { DEFAULT_MATCH } from '../../../src/input/voice/match';

describe('voice thresholds', () => {
  it('the matcher defaults are exactly the configured numbers, none of its own (R9)', () => {
    expect(DEFAULT_MATCH).toEqual({ accept: VOICE_ACCEPT, margin: VOICE_MARGIN, askMin: VOICE_ASK_MIN, maxChars: VOICE_MAX_CHARS, tokenWeight: VOICE_TOKEN_WEIGHT });
    expect([VOICE_ACCEPT, VOICE_MARGIN, VOICE_TOKEN_WEIGHT]).toEqual([0.72, 0.1, 0.6]);
  });

  it('the shipped values are valid and sit in T', () => {
    expect(validateThresholds()).toEqual([]);
    expect([T.VOICE_TOKEN_WEIGHT, T.VOICE_ASK_MIN, T.VOICE_MAX_CHARS]).toEqual([0.6, 0.45, 400]);
  });

  it.each([
    ['VOICE_TOKEN_WEIGHT', 0.4], ['VOICE_TOKEN_WEIGHT', 0.9], ['VOICE_ASK_MIN', 0.2], ['VOICE_ASK_MIN', 0.7], ['VOICE_MAX_CHARS', 100], ['VOICE_MAX_CHARS', 5_000],
  ] as const)('rejects %s = %s', (k, v) => {
    expect(validateThresholds({ ...T, [k]: v })).toContain(`${k} out of range`);
  });

  it('asking can never start below the accept score, and sound alone can never ask', () => {
    expect(validateThresholds({ ...T, VOICE_ASK_MIN: 0.6, VOICE_ACCEPT: 0.55 })).toContain('VOICE_ASK_MIN must not exceed VOICE_ACCEPT');
    // sound is worth 1 - 0.7 = 0.3; a floor of 0.3 would let a misspelling alone ask
    expect(validateThresholds({ ...T, VOICE_TOKEN_WEIGHT: 0.7, VOICE_ASK_MIN: 0.3 })).toContain('VOICE_ASK_MIN must exceed 1 - VOICE_TOKEN_WEIGHT');
    expect(validateThresholds({ ...T, VOICE_TOKEN_WEIGHT: 0.5, VOICE_ASK_MIN: 0.45 })).toContain('VOICE_ASK_MIN must exceed 1 - VOICE_TOKEN_WEIGHT');
  });
});
