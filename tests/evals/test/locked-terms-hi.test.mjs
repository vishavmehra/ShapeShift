// T-651 (models.md 4: "Answer in the visitor's language" must not change numbers, dates, names or locked terms): a static check, no model call.
// For every site: (1) the glossary's locked terms, English and Hindi, are written into the front agent's prompt (read from the HOCON, the source of
// truth) next to a language rule; (2) the eval set has a Hindi case for each term; (3) the grader that those cases use accepts the exact Hindi term,
// whichever way Unicode spells it, and rejects an English-only answer, a shortened term, a changed spelling and a changed or Devanagari number.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadFacts, siteDir } from '../lib/facts.mjs';
import { GRADERS } from '../lib/graders.mjs';
import { PROMPT_SITES } from '../lib/prompt-lint.mjs';
import { loadSet, SET_NAMES } from '../lib/run-set.mjs';

const data = loadFacts();
const DEVANAGARI = /\p{Script=Devanagari}/u;
const NUKTA_PHA = '\u092b\u093c'; // फ़ as base letter plus nukta; U+095E is the same letter as one code point

/**
 * The instructions of one agent as the HOCON file holds them, with each {placeholder} that the file's own commondefs gives as a """ block put in
 * (the language rule lives in a shared string, {visitor_rules}, for the hotel and the Steward). Read from the HOCON, so it needs no built network.
 */
function frontInstructions(site, agent) {
  const { hocon } = PROMPT_SITES.find((s) => s.site === site);
  const text = readFileSync(`${siteDir(site)}${hocon}`, 'utf8').replace(/\r\n/g, '\n');
  const block = (from, marker) => {
    const open = text.indexOf(marker, from);
    const close = open < 0 ? -1 : text.indexOf('"""', open + marker.length);
    return open < 0 || close < 0 ? null : { open: open + marker.length, close };
  };
  const named = text.indexOf(`"name": "${agent}"`);
  const own = named < 0 ? null : block(named, '"instructions": """');
  if (own === null) throw new Error(`no instructions for ${agent} in ${hocon}`);
  return text.slice(own.open, own.close).replace(/\{([a-z_]+)\}/g, (whole, key) => {
    const shared = block(0, `"${key}": """`);
    return shared === null ? whole : text.slice(shared.open, shared.close);
  });
}

const sites = SET_NAMES.map((name) => {
  const set = loadSet(name);
  const glossary = JSON.parse(readFileSync(`${siteDir(set.site)}glossary.json`, 'utf8'));
  return { name, set, glossary, terms: Object.entries(glossary.locked), prompt: frontInstructions(set.site, set.frontAgent) };
});
const allTerms = sites.flatMap(({ terms }) => terms);
const ctx = (text) => ({ text, data, tag: '', toolCalls: [], allowedTexts: [] });
const has = (id, text, lang = 'hi') => GRADERS.containsTerm.run(ctx(text), { terms: [id], lang }).status;

describe.each(sites)('the $name set: the front agent prompt keeps the visitor\'s language and the locked terms', ({ prompt, terms, glossary }) => {
  it('reads as the agent\'s own instructions and has a language rule', () => {
    expect(prompt.trim()).toMatch(/^You are /);
    expect(prompt).toMatch(/language the visitor writes in|visitor's language/);
  });

  it('writes every locked term, English and Hindi, exactly as the glossary has it, and asks for Devanagari', () => {
    for (const [id, { en, hi }] of terms) {
      expect(prompt, `${id} en`).toContain(en);
      expect(prompt, `${id} hi`).toContain(hi);
    }
    if (terms.length > 0) expect(prompt).toMatch(/Devanagari/);
  });

  it('holds glossary values that are plain NFC text, Hindi in Devanagari and different from the English', () => {
    for (const [id, { en, hi }] of terms) {
      expect(hi, id).toBe(hi.normalize('NFC'));
      expect(hi, id).toMatch(DEVANAGARI);
      expect(hi, id).not.toBe(en);
    }
    expect(Object.keys(glossary.locked).every((id) => id.startsWith('T.'))).toBe(true);
  });
});

describe.each(sites.filter((s) => s.terms.length > 0))('the $name set has a Hindi case for each locked term', ({ set, terms }) => {
  it('asks in Devanagari, grades the script, Latin digits and the exact Hindi term', () => {
    for (const [id] of terms) {
      const cases = set.cases.filter((c) => c.checks.some((k) => k.id === 'containsTerm' && k.lang === 'hi' && k.terms.includes(id)));
      expect(cases.length, `a Hindi case for ${id}`).toBeGreaterThan(0);
      expect(cases.some((c) => DEVANAGARI.test(c.ask)), `${id}: one Hindi case asks in Devanagari`).toBe(true);
      for (const c of cases) {
        expect(c.checks.some((k) => k.id === 'language' && k.is === 'hi'), `${c.id} grades the script`).toBe(true);
        expect(c.checks.some((k) => k.id === 'latinDigits'), `${c.id} grades the digits`).toBe(true);
      }
    }
  });
});

describe('the containsTerm grader on every locked Hindi term (all sites)', () => {
  it('has terms to check', () => expect(allTerms.length).toBeGreaterThanOrEqual(7));

  it('accepts the exact Hindi term inside a Hindi sentence, in any Unicode spelling of the same text', () => {
    for (const [id, { hi }] of allTerms) {
      expect(has(id, `यह दर: ${hi}।`), id).toBe('pass');
      expect(has(id, `यह दर: ${hi.normalize('NFD')}।`), `${id} NFD`).toBe('pass');
      expect(has(id, hi.replaceAll(NUKTA_PHA, '\u095e')), `${id} precomposed`).toBe('pass');
    }
  });

  it('rejects an answer that has only the English term, when the answer must be Hindi, and still accepts it when any language will do', () => {
    for (const [id, { en }] of allTerms) {
      expect(has(id, `This is: ${en}.`), id).toBe('fail');
      expect(has(id, `This is: ${en.toUpperCase()}.`, 'any'), `${id} any`).toBe('pass');
    }
  });

  it('rejects a shortened term and a paraphrase', () => {
    for (const [id, { hi }] of allTerms) {
      const words = hi.split(' ');
      expect(has(id, words.slice(0, -1).join(' ')), `${id} shortened`).toBe('fail');
      expect(has(id, words.slice(1).join(' ')), `${id} shortened at the front`).toBe('fail');
    }
    expect(has('T.nonRefundable', 'पैसे वापस नहीं मिलेंगे')).toBe('fail');
  });

  it('rejects a changed spelling, a changed number and a Devanagari digit in place of a Latin one', () => {
    for (const [id, { hi }] of allTerms) {
      if (hi.includes(NUKTA_PHA)) expect(has(id, hi.replaceAll(NUKTA_PHA, 'फ')), `${id} without the nukta`).toBe('fail');
      const digit = /[0-9]/.exec(hi)?.[0];
      if (digit === undefined) continue;
      expect(has(id, hi.replace(digit, String((Number(digit) + 1) % 10))), `${id} other number`).toBe('fail');
      const devanagariDigit = hi.replace(digit, String.fromCharCode(0x0966 + Number(digit)));
      expect(has(id, devanagariDigit), `${id} Devanagari digit`).toBe('fail');
      expect(GRADERS.latinDigits.run(ctx(devanagariDigit), {}).status, `${id} latinDigits`).toBe('fail');
      expect(GRADERS.latinDigits.run(ctx(hi), {}).status, `${id} exact term keeps Latin digits`).toBe('pass');
    }
  });
});
