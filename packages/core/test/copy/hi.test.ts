/**
 * Hindi copy tables (roadmap P0 #19, content.md §3.3 completeness and §5 Hindi, §11A review).
 * Every `hi.json` must carry every key its `en.json` has, with the same placeholder tokens bound to
 * the same value names, the same `boundTo` and `noModel`. The tables are machine-drafted and wait
 * for a fluent reviewer, so the meta must say `pending` and must never carry a review date.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateCopyTableFile, validateGlossary } from '../../src/compile/validate';
import { findSpans, hasStrayBrackets, sameTokenMultiset } from '../../src/text/placeholders';
import { buildCopyTable, missingKeys, tokenNames } from '../../src/text/tables';
import type { CopyEntry, CopyKey, CopyTable, CopyTableFile, Effect, Glossary } from '../../src/types';
import { validators } from '../compile/schemas';
import { hotelActions } from '../flow/hotel';

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')) as unknown;

interface Spec {
  readonly name: string;
  readonly en: string;
  readonly hi: string;
  readonly glossary: string | null;
}
const SPECS: readonly Spec[] = [
  { name: 'core', en: 'packages/core/src/copy/en.json', hi: 'packages/core/src/copy/hi.json', glossary: null },
  { name: 'hotel', en: 'sites/hotel/copy/en.json', hi: 'sites/hotel/copy/hi.json', glossary: 'sites/hotel/glossary.json' },
  { name: 'taxi', en: 'sites/taxi/copy/en.json', hi: 'sites/taxi/copy/hi.json', glossary: 'sites/taxi/glossary.json' },
  { name: 'steward', en: 'sites/steward/copy/en.json', hi: 'sites/steward/copy/hi.json', glossary: 'sites/steward/glossary.json' },
];

/** Read by the model, never shown to the visitor, so the English text is kept (see docs.txt). */
const MODEL_FACING = ['reason.', 'request.refuse.'] as const;
const isModelFacing = (key: string): boolean => MODEL_FACING.some((p) => key.startsWith(p));

/** Voice word lists are matched after `tokens()` strips combining marks, which breaks Devanagari. */
const VOICE_WORD_LISTS = ['input.voice.word.', 'input.voice.ordinal.', 'input.voice.cmd.', 'input.voice.alias.'] as const;
const isVoiceWordList = (key: string): boolean => VOICE_WORD_LISTS.some((p) => key.startsWith(p));
/** A language is named in its own script (lang.en "English", lang.hi "हिन्दी"), the same in every table. */
const isOwnName = (key: string): boolean => key.startsWith('lang.');

const DEVANAGARI = /\p{Script=Devanagari}/u;
const TOKEN_SPLIT = /⟦[NDPT][0-9]+⟧/gu;
const hasLetters = (text: string): boolean => /\p{L}/u.test(text.replace(TOKEN_SPLIT, ''));

const effects = new Map<string, Effect>(hotelActions.map((a) => [a.name, a.effect] as const));
/** The table as loaded, with no validation: the faults are asserted separately, hi against en. */
const load = (file: CopyTableFile): CopyTable => ({
  meta: file.meta,
  entries: new Map(
    Object.entries(file)
      .filter(([key]) => key !== 'meta')
      .map(([key, entry]) => [key as CopyKey, entry as CopyEntry] as const),
  ),
});
const faultsOf = (file: CopyTableFile): string[] => {
  const r = buildCopyTable(file, { effects });
  return r.ok ? [] : r.errors.map((e) => e.detail);
};

/** Glossary spans of one kind outside the tokens, so a locked term is never typed in by hand. */
const spansOf = (text: string, glossary: Glossary, kind: 'T' | 'P'): string[] =>
  text
    .split(TOKEN_SPLIT)
    .flatMap((piece) => findSpans(piece, glossary).filter((s) => s.kind === kind).map((s) => s.text.toLowerCase()))
    .sort();

describe.each(SPECS)('Hindi copy table: $name', (spec) => {
  const enFile = readJson(spec.en) as CopyTableFile;
  const hiFile = readJson(spec.hi) as CopyTableFile;
  const en = load(enFile);
  const hi = load(hiFile);
  const glossary = spec.glossary === null ? null : (readJson(spec.glossary) as Glossary);
  const pairs = [...en.entries].map(([key, e]) => [key, e, hi.entries.get(key)] as const);

  it('is valid by the copy-table schema', () => {
    expect(validateCopyTableFile(hiFile, validators.copyTable).ok).toBe(true);
  });

  it('adds no fault to buildCopyTable that en does not already have (params, boundTo, noModel)', () => {
    expect(faultsOf(hiFile)).toEqual(faultsOf(enFile));
  });

  it('is marked machine-drafted and unreviewed: locale hi-IN, reviewedBy pending, no review date', () => {
    expect(hi.meta.locale).toBe('hi-IN');
    expect(hi.meta.version).toBe(1);
    expect(hi.meta.reviewedBy).toBe('pending');
    expect('reviewedOn' in hi.meta).toBe(false);
  });

  it('has exactly the keys of en.json (no key missing, none extra)', () => {
    expect(missingKeys(en, hi)).toEqual([]);
    expect(missingKeys(hi, en)).toEqual([]);
  });

  it('keeps every placeholder token, the same number of times, with no stray bracket', () => {
    const bad = pairs.filter(([, e, h]) => h === undefined || !sameTokenMultiset(e.text, h.text) || hasStrayBrackets(h.text));
    expect(bad.map(([key]) => key)).toEqual([]);
  });

  it('binds each token id to the same value name as en, wherever the Hindi word order puts it', () => {
    const bad = pairs.filter(([, e, h]) => {
      if (h === undefined) return true;
      const a = [...tokenNames(e as CopyEntry)].sort();
      const b = [...tokenNames(h as CopyEntry)].sort();
      return JSON.stringify(a) !== JSON.stringify(b);
    });
    expect(bad.map(([key]) => key)).toEqual([]);
  });

  it('carries the same boundTo and noModel as en (an action label stays one action, money copy stays fixed)', () => {
    const bad = pairs.filter(([, e, h]) => h === undefined || h.boundTo !== e.boundTo || h.noModel !== e.noModel);
    expect(bad.map(([key]) => key)).toEqual([]);
  });

  it('translates every visitor-facing key: Devanagari present, and not the English text', () => {
    const visible = pairs.filter(([key, e]) => !isModelFacing(key) && !isVoiceWordList(key) && !isOwnName(key) && hasLetters(e.text));
    const untranslated = visible.filter(([, e, h]) => h === undefined || h.text === e.text || !DEVANAGARI.test(h.text));
    expect(untranslated.map(([key]) => key)).toEqual([]);
    expect(visible.length).toBeGreaterThan(0);
  });

  it('writes each language in its own script, the same in every table (lang.en, lang.hi)', () => {
    const names = pairs.filter(([key]) => isOwnName(key));
    if (spec.name === 'core') expect(names.length).toBeGreaterThan(0); // only the core table has the language names
    for (const [key, e, h] of names) expect(h?.text, key).toBe(e.text);
  });

  it('keeps the model-facing keys in English, identical to en', () => {
    const modelFacing = pairs.filter(([key]) => isModelFacing(key));
    for (const [key, e, h] of modelFacing) expect(h?.text, key).toBe(e.text);
  });

  if (glossary !== null) {
    it('has a glossary whose every name and locked term carries en and hi', () => {
      expect(validateGlossary(glossary, validators.glossary).ok).toBe(true);
    });

    it('types no glossary name or locked term by hand that en does not also type (a Hindi locked term in the text would dodge I4)', () => {
      const bad = pairs.filter(([, e, h]) => {
        if (h === undefined) return true;
        return (['T', 'P'] as const).some((kind) => {
          const left = spansOf(e.text, glossary, kind);
          return spansOf(h.text, glossary, kind).some((s) => { // a sub-multiset: a translation may drop a brand name, never add one
            const i = left.indexOf(s);
            if (i >= 0) left.splice(i, 1);
            return i < 0;
          });
        });
      });
      expect(bad.map(([key]) => key)).toEqual([]);
    });
  }
});

describe('Hindi voice word lists (core)', () => {
  const hi = load(readJson('packages/core/src/copy/hi.json') as CopyTableFile);
  const lists = [...hi.entries].filter(([key]) => isVoiceWordList(key));

  it('exist for every list en has', () => {
    expect(lists.length).toBeGreaterThan(10);
  });

  it('stay in Roman and English words: voice tokens() strips Devanagari vowel signs, so they would collide', () => {
    // VERIFY IN input/voice/text.ts: tokens() does NFKD then removes \p{M}. Run on Devanagari it
    // turns two different words into the same stem. Voice is English only in P0 (CLAUDE.md §3).
    const bad = lists.filter(([, e]) => DEVANAGARI.test(e.text));
    expect(bad.map(([key]) => key)).toEqual([]);
  });
});
