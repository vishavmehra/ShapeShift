// PR-style properties for the Concierge check (prompts §3.5, security TB-1): whatever a model writes and whatever
// the tools returned, no sentence with a number, number word, locked term or name that the data does not hold
// reaches the log; and every sentence built only from what the data holds is shown.
// The oracle is deliberately crude and does not share code with the check: digit runs and lower-case substrings.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAnswer, type Piece } from '../../src/concierge/answer';
import type { RuntimeStreamEvent } from '../../src/ports/runtime-engine';
import { createSplitter, type Part } from '../../src/concierge/sentences';
import { vetSentence } from '../../src/concierge/vet';
import { ctx, glossary } from './fixtures';

const FILLER = ['The', 'room', 'has', 'a', 'quiet', 'sunny', 'view', 'and', 'is', 'near', 'the', 'lift', 'Please', 'ask', 'desk', 'about', 'this'];
const WORDS: Readonly<Record<string, string>> = { two: '2', three: '3', five: '5', twelve: '12' };
const NAMES = Object.values(glossary.names).map((n) => n.en);
const TERMS = Object.values(glossary.locked).map((t) => t.en);
const DATES = ['2027-03-14', '2027-04-02', '2026-12-31'];

type Fact = { kind: 'int'; v: number } | { kind: 'word'; v: string } | { kind: 'name' | 'term' | 'date'; v: string };

const factArb: fc.Arbitrary<Fact> = fc.oneof(
  fc.nat({ max: 99_999 }).map((v): Fact => ({ kind: 'int', v })),
  fc.constantFrom(...Object.keys(WORDS)).map((v): Fact => ({ kind: 'word', v })),
  fc.constantFrom(...NAMES).map((v): Fact => ({ kind: 'name', v })),
  fc.constantFrom(...TERMS).map((v): Fact => ({ kind: 'term', v })),
  fc.constantFrom(...DATES).map((v): Fact => ({ kind: 'date', v })),
);
const text = (f: Fact): string => String(f.v);
/** How a data source might carry a fact: a bare value, inside a sentence of its own, or as a glossary id. */
const carried = (f: Fact, how: number): unknown => {
  if (f.kind === 'int') return how % 2 === 0 ? f.v : `Total ${f.v} only`;
  if (f.kind === 'word') return { count: WORDS[f.v] };
  return how % 2 === 0 ? f.v : `About ${f.v}.`;
};

const piece = fc.oneof(fc.constantFrom(...FILLER).map((w): Fact | string => w), factArb);
const sentenceArb = fc.array(piece, { minLength: 1, maxLength: 12 }).map((ps) => `${ps.map((p) => (typeof p === 'string' ? p : text(p))).join(' ')}.`);
const evidenceArb = fc.array(fc.tuple(factArb, fc.nat({ max: 3 })), { maxLength: 10 }).map((fs) => fs.map(([f, how]) => carried(f, how)));

const runs = (s: string): string[] => s.match(/\d+/g) ?? [];

/** The crude oracle: what a shown sentence is not allowed to hold, given the evidence as plain text. */
function violations(shown: string, evidence: unknown): string[] {
  const data = JSON.stringify(evidence).toLowerCase();
  const dataRuns = new Set(runs(data));
  const bad: string[] = [];
  const lower = shown.toLowerCase();
  for (const r of runs(shown)) if (!dataRuns.has(r)) bad.push(`number ${r}`);
  for (const [w, digits] of Object.entries(WORDS)) if (new RegExp(`\\b${w}\\b`, 'i').test(shown) && !dataRuns.has(digits)) bad.push(`word ${w}`);
  for (const [id, n] of Object.entries(glossary.names)) if (lower.includes(n.en.toLowerCase()) && !data.includes(n.en.toLowerCase()) && !data.includes(`"${id}"`)) bad.push(`name ${n.en}`);
  for (const [id, t] of Object.entries(glossary.locked)) if (lower.includes(t.en.toLowerCase()) && !data.includes(t.en.toLowerCase()) && !data.includes(id.toLowerCase())) bad.push(`term ${t.en}`);
  return bad;
}

describe('PR concierge-1: nothing the data does not hold is shown', () => {
  it('vetSentence', () => {
    let shown = 0;
    fc.assert(
      fc.property(sentenceArb, evidenceArb, (sentence, evidence) => {
        const v = vetSentence(sentence, ctx(evidence));
        if (!v.ok) return;
        shown += 1;
        expect(violations(v.text, evidence)).toEqual([]);
      }),
      { numRuns: 1_500 },
    );
    expect(shown).toBeGreaterThan(50); // the property is not passing by rejecting everything
  });

  it('createAnswer, with the text cut into chunks anywhere', () => {
    let shown = 0;
    fc.assert(
      fc.property(fc.array(sentenceArb, { minLength: 1, maxLength: 4 }), evidenceArb, fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 6 }), (sentences, evidence, cuts) => {
        const answer = createAnswer({ glossary, locale: 'en-IN', evidence: () => evidence, maxEvidenceNodes: 5_000, allowed: () => [] });
        const whole = `${sentences.join(' ')}`;
        const pieces: Piece[] = [];
        // The pieces tile the text: each is as long as the step to the next (before 2026-12-27 they were offset by one, so they overlapped and skipped).
        for (let i = 0, k = 0; i < whole.length; ) {
          const n = cuts[k++ % cuts.length] ?? 1;
          const delta = whole.slice(i, i + n);
          i += n;
          pieces.push(...answer.push({ type: 'agent.output.delta', visibility: 'user', delta } as unknown as RuntimeStreamEvent));
        }
        pieces.push(...answer.finish({}));
        for (const p of pieces) if (p.kind === 'sentence') {
          shown += 1;
          expect(violations(p.text, evidence)).toEqual([]);
        }
      }),
      { numRuns: 400 },
    );
    expect(shown).toBeGreaterThan(20);
  });
});

describe('PR concierge-2: a sentence built only from the data is shown', () => {
  it('vetSentence', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(factArb, fc.nat({ max: 3 })), { minLength: 1, maxLength: 6 }), fc.array(fc.constantFrom(...FILLER), { minLength: 1, maxLength: 5 }), (facts, filler) => {
        const evidence = facts.map(([f, how]) => carried(f, how));
        const sentence = `${filler.join(' ')} ${facts.map(([f]) => text(f)).join(' and ')}.`;
        const v = vetSentence(sentence, ctx(evidence));
        expect(v).toMatchObject({ ok: true });
      }),
      { numRuns: 1_000 },
    );
  });
});

describe('PR concierge-3: the splitter does not care where the text was cut', () => {
  const sentence = fc.array(fc.constantFrom(...FILLER, '4.5', '2027-03-14', 'Rs.'), { minLength: 1, maxLength: 6 }).map((ws) => {
    const [first = 'The', ...rest] = ws;
    return `${[first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ')}.`; // starts with a capital, as a model writes it
  });
  // A line holds one or two sentences; a SUGGEST line is a line of its own, so every line ends with a newline.
  const sentenceLine = fc.array(sentence, { minLength: 1, maxLength: 2 }).map((ss) => `${ss.join(' ')}\n`);
  const suggestLine = fc.constantFrom('review', 'back', 'rooms').map((id) => `SUGGEST: ${id}\n`);
  const lines = fc.array(fc.oneof(sentenceLine, suggestLine), { minLength: 1, maxLength: 5 });
  const shown = (parts: readonly Part[]): string[] => parts.map((p) => (p.kind === 'sentence' ? p.text : `SUGGEST ${p.id}`));
  it('sentences and suggestions', () => {
    fc.assert(
      fc.property(lines, fc.array(fc.integer({ min: 1, max: 7 }), { minLength: 1, maxLength: 5 }), (ls, cuts) => {
        const whole = ls.join('');
        const one = createSplitter('en-IN');
        const expected = shown([...one.feed(whole), ...one.flush()]);
        const many = createSplitter('en-IN');
        const got: Part[] = [];
        for (let i = 0, k = 0; i < whole.length; k += 1) {
          const n = cuts[k % cuts.length] ?? 1;
          got.push(...many.feed(whole.slice(i, i + n)));
          i += n;
        }
        got.push(...many.flush());
        expect(shown(got)).toEqual(expected);
      }),
      { numRuns: 500 },
    );
  });
});
