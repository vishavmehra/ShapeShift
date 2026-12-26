/**
 * PR-18, the matcher half (positive and negative): whatever is said, on whatever screen, the result
 * names only a control from that screen, a closed command or the visitor's own question; it is the
 * same every time; it does not care about case, punctuation or politeness; and a control that asks
 * for a confirmation never answers to a synonym.
 */
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { matchUtterance } from '../../../src/input/voice/match';
import { tokens } from '../../../src/input/voice/text';
import type { Candidate, MatchResult } from '../../../src/input/voice/types';
import { DETAILS, LEX, REVIEW, ROOMS, button, choose } from './fixtures';
import { VOICE_ACCEPT } from '../../../src/config/thresholds';

// Thousands of random cases: a slow or busy machine needs more than the default 5 s, and that is not a failure of the rule.
vi.setConfig({ testTimeout: 60_000 });

const WORDS = ['garden', 'sea', 'view', 'room', 'suite', 'book', 'this', 'back', 'go', 'on', 'continue', 'more', 'next', 'page', 'first', 'second',
  'last', 'one', 'two', '3', 'the', 'please', 'help', 'repeat', 'pause', 'is', 'what', 'banana', 'yes', 'no', 'ahead', 'confirm', 'courtyard', 'gardin'];
const candidate = fc
  .record({
    label: fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 4 }).map((w) => w.join(' ')),
    n: fc.integer({ min: 1, max: 4 }),
    kind: fc.constantFrom('choose', 'back', 'more', 'activate'),
    commit: fc.constantFrom(undefined, 'write', 'irreversible'),
  })
  .map((r): Candidate => ({ label: r.label, intent: r.kind === 'choose' ? { kind: 'choose', n: r.n } : { kind: r.kind }, ...(r.commit === undefined ? {} : { commit: r.commit }) }));
const screens = fc.oneof(fc.constantFrom(ROOMS, REVIEW, DETAILS, []), fc.array(candidate, { maxLength: 6 }));
const said = fc.array(fc.constantFrom(...WORDS), { maxLength: 7 }).map((w) => w.join(' '));

/** The broken rules in one result, or null: anything outside the screen, the closed commands and the words said. */
function offScreen(r: MatchResult, screen: readonly Candidate[], text: string): string | null {
  const on = (c: Candidate): boolean => screen.includes(c);
  switch (r.kind) {
    case 'press':
    case 'ask':
      return on(r.candidate) ? null : `${r.kind} of a control that is not on the screen`;
    case 'ask-which':
      return r.candidates.every(on) && r.candidates[0] !== r.candidates[1] ? null : 'ask-which names a control that is not on the screen';
    case 'command':
      return ['help', 'repeat', 'pause'].includes(r.intent.kind) ? null : 'a command outside the closed set';
    case 'question':
      return r.text === text.trim() ? null : 'a question with words the visitor did not say';
    case 'none':
      return null;
  }
}

describe('PR-18 (matcher): nothing maps to an action that is not on screen', () => {
  it('holds for any words on any screen, and the answer is the same every time', () => {
    fc.assert(
      fc.property(screens, said, (screen, text) => {
        const r = matchUtterance(text, screen, LEX);
        expect(matchUtterance(text, screen, LEX)).toEqual(r);
        return offScreen(r, screen, text) === null;
      }),
      { numRuns: 2000 },
    );
  });

  it('holds for any text at all, including long, odd and empty', () => {
    fc.assert(
      fc.property(screens, fc.string({ maxLength: 500 }), (screen, text) => offScreen(matchUtterance(text, screen, LEX), screen, text) === null),
      { numRuns: 1000 },
    );
  });

  it('a press is sure, an ask is not, and two it cannot tell apart are never pressed', () => {
    fc.assert(
      fc.property(screens, said, (screen, text) => {
        const r = matchUtterance(text, screen, LEX);
        if (r.kind === 'press') return r.score >= VOICE_ACCEPT - 1e-9;
        if (r.kind === 'ask') return r.score < VOICE_ACCEPT;
        return true;
      }),
      { numRuns: 2000 },
    );
  });

  it('case, punctuation and a polite "please" do not change the answer', () => {
    const same = (a: MatchResult, b: MatchResult): boolean => (a.kind === 'question' ? b.kind === 'question' : JSON.stringify(a) === JSON.stringify(b));
    fc.assert(
      fc.property(screens, said, (screen, text) => {
        fc.pre(tokens(text).some((t) => !LEX.filler.has(t))); // an utterance of only "please" says nothing to be polite about
        const base = matchUtterance(text, screen, LEX);
        return same(base, matchUtterance(text.toUpperCase(), screen, LEX)) && same(base, matchUtterance(`${text}, please.`, screen, LEX));
      }),
      {
        numRuns: 1000,
        // Pinned counterexamples (seeds 90477993, -2145037923, 693571774, -452041662): a label that is also a question word.
        examples: [
          [[{ label: 'is', intent: { kind: 'choose', n: 1 } }], 'is'],
          [[{ label: 'what', intent: { kind: 'choose', n: 1 } }], 'what'],
        ],
      },
    );
  });

  it('a control that asks for a confirmation never answers to a synonym', () => {
    const synonyms = [...LEX.alias.back, ...LEX.alias.more, ...LEX.alias.primary].map((p) => p.join(' '));
    const label = fc.constantFrom('Pay now', 'Book this room', 'Confirm payment', 'Hold the room');
    fc.assert(
      fc.property(fc.constantFrom('write', 'irreversible'), label, fc.constantFrom(...synonyms), (commit, name, text) => {
        const screen = [button('activate', name, commit)];
        return matchUtterance(text, screen, LEX).kind === 'none';
      }),
    );
  });

  it('options are numbered by position: "the nth one" is the nth option, for any screen', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'), { minLength: 1, maxLength: 5 }).map((a) => a.map((x, i) => `${x}${i}`)), (names) => {
        const screen = names.map((n, i) => choose(i + 1, `Choose ${n}`));
        const word = ['first', 'second', 'third', 'fourth', 'fifth'];
        return names.every((_n, i) => {
          const r = matchUtterance(`the ${word[i]} one`, screen, LEX);
          return r.kind === 'press' && r.candidate === screen[i];
        });
      }),
    );
  });

  it('NEGATIVE: the checker catches a result that names a control that is not on the screen', () => {
    const ghost = button('back', 'Back');
    expect(offScreen({ kind: 'press', candidate: ghost, score: 1 }, [button('activate', 'Pay')], 'back')).toMatch(/not on the screen/);
    expect(offScreen({ kind: 'ask-which', candidates: [ghost, ghost] }, [ghost], 'back')).toMatch(/not on the screen/);
    expect(offScreen({ kind: 'command', intent: { kind: 'pause' } }, [], 'pause')).toBeNull();
  });

  it('NEGATIVE: a matcher that treats "back" as always available is caught on random screens', () => {
    const ghostBack = button('back', 'Back');
    const naive = (text: string, screen: readonly Candidate[]): MatchResult =>
      text.includes('back') ? { kind: 'press', candidate: ghostBack, score: 1 } : matchUtterance(text, screen, LEX);
    const r = fc.check(fc.property(screens, said, (screen, text) => offScreen(naive(text, screen), screen, text) === null), { numRuns: 500 });
    expect(r.failed).toBe(true);
  });
});
