// A refusal always has words for the visitor (B-071, CN-19): the engine's line for a refused press, and the
// hotel's line for each code its actions can refuse with.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { REFUSED_KEYS, codesWithoutStatus, refusalKey, statusReasonKey, type RefusalReason } from '../../src/flow/reasons';
import { hasStrayBrackets } from '../../src/text/placeholders';

const readJson = (path: string): Record<string, { text: string }> =>
  JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')) as Record<string, { text: string }>;

const reason = fc.constantFrom<RefusalReason>('required', 'invalid');
const problem = reason.map((r) => ({ reason: r }));

describe('refusalKey: one line for a refused press', () => {
  it('is nothing for no refusal, and a missing answer outranks an unusable one (property)', () => {
    expect(refusalKey([])).toBeNull();
    fc.assert(
      fc.property(fc.array(problem, { minLength: 1, maxLength: 8 }), (problems) => {
        const want = problems.some((p) => p.reason === 'required') ? REFUSED_KEYS.required : REFUSED_KEYS.invalid;
        expect(refusalKey(problems)).toBe(want);
      }),
    );
  });

  it('both lines exist in the core copy, in English and Hindi, with no token (nothing is passed with them)', () => {
    for (const file of ['en', 'hi']) {
      const table = readJson(`packages/core/src/copy/${file}.json`);
      for (const key of Object.values(REFUSED_KEYS)) {
        expect(table[key]?.text, `${file}: ${key}`).toBeTruthy();
        expect(table[key]?.text).not.toMatch(/⟦/);
      }
    }
  });
});

describe('codesWithoutStatus: every refusal code has a line the visitor can hear', () => {
  it('flags exactly the codes that have assistant words and no status line (property)', () => {
    const codes = ['A_ONE', 'B_TWO', 'C_THREE', 'D_FOUR'];
    fc.assert(
      fc.property(fc.subarray(codes), fc.subarray(codes), (written, said) => {
        const keys = [...written.map((c) => `reason.${c}`), ...said.map(statusReasonKey), 'reason.A_ONE.none', 'step.title'];
        const want = written.filter((c) => !said.includes(c)).sort();
        expect(codesWithoutStatus(keys)).toEqual(want);
      }),
    );
  });

  it('leaves DECLINED to the engine, and ignores variants and other keys', () => {
    expect(codesWithoutStatus(['reason.DECLINED', 'reason.DATE_FULL.none', 'status.reason.DATE_FULL', 'x.reason.Y'])).toEqual([]);
  });

  it('the hotel has a line for every code its actions refuse with, and each line is a plain sentence', () => {
    for (const file of ['en', 'hi']) {
      const table = readJson(`sites/hotel/copy/${file}.json`);
      expect(codesWithoutStatus(Object.keys(table)), `hotel ${file}`).toEqual([]);
      for (const [key, entry] of Object.entries(table)) {
        if (!key.startsWith('status.reason.')) continue;
        expect(entry.text, key).not.toMatch(/⟦/); // no token: the status line takes no values
        expect(hasStrayBrackets(entry.text)).toBe(false);
      }
    }
  });
});
