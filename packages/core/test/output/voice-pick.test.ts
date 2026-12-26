import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pickVoice } from '../../src/output/voice-pick';
import { voice } from './fake-synth';

describe('pickVoice: device-local voices only, by locale', () => {
  it('prefers an exact language-and-region match over a same-language voice', () => {
    const us = voice('en-US');
    const india = voice('en-IN');
    expect(pickVoice([us, india], 'en-IN')).toBe(india);
    expect(pickVoice([india, us], 'en-US')).toBe(us);
  });

  it('falls back to the same language when the region has no voice (en-IN site, en-US device)', () => {
    const us = voice('en-US');
    expect(pickVoice([voice('hi-IN'), us], 'en-IN')).toBe(us);
  });

  it('picks the Hindi voice for hi-IN, and never an English one for Hindi text', () => {
    const hi = voice('hi-IN');
    expect(pickVoice([voice('en-IN'), hi], 'hi-IN')).toBe(hi);
    expect(pickVoice([voice('en-IN'), voice('en-US')], 'hi-IN')).toBeNull();
  });

  it('never picks a server voice, even when it is the only match or the default', () => {
    const online = voice('hi-IN', { localService: false, default: true });
    expect(pickVoice([online], 'hi-IN')).toBeNull();
    const local = voice('hi-IN');
    expect(pickVoice([online, local], 'hi-IN')).toBe(local);
  });

  it('among equals the default voice wins, else the first listed', () => {
    const a = voice('en-IN');
    const b = voice('en-IN', { default: true });
    expect(pickVoice([a, b], 'en-IN')).toBe(b);
    expect(pickVoice([a, voice('en-IN')], 'en-IN')).toBe(a);
  });

  it('reads Android-style tags (hi_IN) and is case-blind', () => {
    const hi = voice('hi_IN');
    expect(pickVoice([hi], 'hi-IN')).toBe(hi);
    expect(pickVoice([voice('EN-in')], 'en-IN')).not.toBeNull();
  });

  it('gives nothing for no voices, an empty locale, or a locale with no language', () => {
    expect(pickVoice([], 'en-IN')).toBeNull();
    expect(pickVoice([voice('en-IN')], '')).toBeNull();
    expect(pickVoice([voice('en-IN')], '-IN')).toBeNull();
    expect(pickVoice([voice('')], '')).toBeNull();
  });

  it('property: whatever is chosen is local and speaks the locale\'s language', () => {
    const lang = fc.constantFrom('en-IN', 'en-US', 'hi-IN', 'hi', 'fr-FR', 'en_GB');
    const one = fc.record({ lang, localService: fc.boolean(), default: fc.boolean() });
    fc.assert(
      fc.property(fc.array(one, { maxLength: 8 }), lang, (specs, locale) => {
        const voices = specs.map((s) => voice(s.lang, { localService: s.localService, default: s.default }));
        const picked = pickVoice(voices, locale);
        if (picked === null) {
          const want = locale.replaceAll('_', '-').split('-')[0]?.toLowerCase();
          expect(voices.some((v) => v.localService && v.lang.replaceAll('_', '-').split('-')[0]?.toLowerCase() === want)).toBe(false);
          return;
        }
        expect(picked.localService).toBe(true);
        expect(picked.lang.replaceAll('_', '-').split('-')[0]?.toLowerCase()).toBe(locale.replaceAll('_', '-').split('-')[0]?.toLowerCase());
      }),
    );
  });
});
