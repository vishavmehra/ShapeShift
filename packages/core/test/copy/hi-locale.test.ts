/**
 * The Hindi locale end to end in pure code (roadmap P0 #19): the `-hi` presets say hi-IN in the tag
 * and in the derived tokens, and the formatter gives Indian grouping, Hindi month names and the
 * Hindi locked terms. The browser half is tests/i18n/hi.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { derive } from '../../src/derive/derive';
import { presetDef } from '../../src/steward/presets';
import { buildTag } from '../../src/steward/tag';
import { formatValue, glossaryLang } from '../../src/text/format';
import type { Glossary, NeedsProfile, PresetId } from '../../src/types';

const profile = (preset: PresetId): NeedsProfile => ({ v: 1, needs: {}, updated: '2027-01-02', preset });
const hotel = JSON.parse(
  readFileSync(new URL('../../../../sites/hotel/glossary.json', import.meta.url), 'utf8'),
) as Glossary;
const core = JSON.parse(readFileSync(new URL('../../src/copy/hi.json', import.meta.url), 'utf8')) as {
  meta: { locale: string };
};

describe('the -hi presets', () => {
  it.each([
    ['large-simple-hi', 'large-simple'],
    ['one-step-hi', 'one-step'],
  ] as const)('%s names hi-IN in the tag, the derived tokens and the preset table', (id, family) => {
    expect(presetDef(id).locale).toBe('hi-IN');
    expect(buildTag(profile(id))).toBe(`[preset: ${family}, hi-IN] `);
    const d = derive(profile(id));
    expect(d.tokens.locale).toBe('hi-IN');
    expect(d.tokens.dir).toBe('ltr');
  });

  it('the Hindi core table names the same locale the presets do', () => {
    expect(core.meta.locale).toBe(presetDef('large-simple-hi').locale);
  });
});

describe('formatting for hi-IN', () => {
  it('picks the Hindi glossary column from the locale', () => {
    expect(glossaryLang('hi-IN')).toBe('hi');
    expect(glossaryLang('en-IN')).toBe('en');
  });

  it('groups rupees the Indian way and keeps Latin digits', () => {
    const money = formatValue('N', { money: 125000, currency: 'INR' }, 'hi-IN', hotel);
    expect(money).toMatch(/₹\s?1,25,000/u);
    expect(formatValue('N', 5, 'hi-IN', hotel)).toBe('5');
  });

  it('writes a date day first with the Hindi month name', () => {
    expect(formatValue('D', { date: '2027-03-14' }, 'hi-IN', hotel)).toBe('14 मार्च');
  });

  it('shows a locked term from the glossary in Hindi, and leaves a name as written', () => {
    expect(formatValue('T', 'T.nonRefundable', 'hi-IN', hotel)).toBe('वापसी योग्य नहीं');
    expect(formatValue('T', 'T.freeCancel48', 'hi-IN', hotel)).toBe('आगमन से 48 घंटे पहले तक मुफ़्त रद्दीकरण');
    expect(formatValue('P', 'garden', 'hi-IN', hotel)).toBe('Garden room');
  });
});

describe('the steward privacy wording in Hindi', () => {
  // The tag carries the choice AND the page language, so both lines must say so (B3 wording, 2026-12-22).
  const steward = JSON.parse(
    readFileSync(new URL('../../../../sites/steward/copy/hi.json', import.meta.url), 'utf8'),
  ) as Record<string, { text: string }>;

  it.each(['prefs.intro', 'privacy.one.text'])('%s names the page language as well as the choice', (key) => {
    expect(steward[key]?.text).toContain('भाषा');
    expect(steward[key]?.text).toContain('en-IN');
  });
});

describe('the field and date words in Hindi (tracker T-629, T-630)', () => {
  const words = JSON.parse(readFileSync(new URL('../../src/copy/hi.json', import.meta.url), 'utf8')) as Record<
    string,
    { text: string }
  >;

  it.each([
    ['field.optional', '(वैकल्पिक)'],
    ['field.date.day', 'दिन'],
    ['field.date.month', 'महीना'],
    ['field.date.year', 'वर्ष'],
  ])('%s is %s', (key, text) => {
    expect(words[key]?.text).toBe(text);
  });
});
