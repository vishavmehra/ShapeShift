// Feature flags (roadmap §10H): the table's defaults, safe reading of a site's overrides, and that no flag is a way to open
// the microphone or the camera by itself.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FLAG_DEFAULTS, FLAG_NAMES, resolveFlags } from '../../src/config/flags';
import { HEAD_POINTER_DEFAULT_ON } from '../../src/input/head/config';

describe('the defaults are the roadmap table', () => {
  it('voice and head are offered (opt-in); the five P1 features are off', () => {
    expect(FLAG_DEFAULTS).toEqual({
      'ss.voice': true,
      'ss.head': true,
      'ss.scan': false,
      'ss.livePlanner': false,
      'ss.hiVoice': false,
      'ss.analytics': false,
      'ss.visitorSites': false,
    });
    expect(FLAG_NAMES).toHaveLength(7);
  });

  it('offering the head pointer is not turning it on: the pointer itself is still off until the visitor asks (D-151)', () => {
    expect(FLAG_DEFAULTS['ss.head']).toBe(true);
    expect(HEAD_POINTER_DEFAULT_ON).toBe(false);
  });
});

describe('resolveFlags reads untrusted config safely', () => {
  it('no config, or something that is not an object, gives the defaults', () => {
    for (const bad of [undefined, null, 'ss.voice', 3, true, [], () => 1]) expect(resolveFlags(bad)).toEqual(FLAG_DEFAULTS);
  });

  it('a real boolean for a known name wins; the others keep their default', () => {
    expect(resolveFlags({ 'ss.voice': false, 'ss.scan': true })).toEqual({ ...FLAG_DEFAULTS, 'ss.voice': false, 'ss.scan': true });
  });

  it('text, numbers, null, unknown names and prototype keys change nothing', () => {
    const odd = { 'ss.voice': 'false', 'ss.head': 0, 'ss.scan': 'true', 'ss.livePlanner': 1, 'ss.hiVoice': null, 'ss.nope': true, __proto__: { 'ss.analytics': true } };
    expect(resolveFlags(odd)).toEqual(FLAG_DEFAULTS);
  });

  it('PR: whatever it is given, the result has exactly the seven names, all booleans, and the input is not changed', () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const before = JSON.stringify(input);
        const r = resolveFlags(input);
        expect(Object.keys(r).sort()).toEqual([...FLAG_NAMES].sort());
        expect(Object.values(r).every((v) => typeof v === 'boolean')).toBe(true);
        expect(JSON.stringify(input)).toBe(before);
      }),
      { numRuns: 300 },
    );
  });

  it('PR: a name is true only if it defaults to true or the config said a real true for that name', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.constantFrom(...FLAG_NAMES, 'ss.x', 'voice'), fc.oneof(fc.boolean(), fc.string(), fc.integer())), (cfg) => {
        const r = resolveFlags(cfg);
        for (const name of FLAG_NAMES) {
          const said = (cfg as Record<string, unknown>)[name];
          expect(r[name]).toBe(typeof said === 'boolean' ? said : FLAG_DEFAULTS[name]);
        }
      }),
      { numRuns: 300 },
    );
  });
});
