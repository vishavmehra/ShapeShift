// WCAG 3.1.1 and 2.4.2: the language and title the engine sets on each step (dom/lang-title.ts).
// The DOM helper only touches `documentElement.lang` and `title`, so a plain object stands in for the Document here;
// the real browser is covered by tests/one-step/page-meta.pw.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Tree } from '../../src/compile/render';
import { captureMeta, headingOf, langOf, restoreMeta, setPageMeta, titleOf } from '../../src/dom/lang-title';

const fakeDoc = (lang: string, title: string): Document => ({ documentElement: { lang }, title }) as unknown as Document;
const t = (tag: string, attrs: Record<string, string> = {}, children: Tree[] = []): Tree => ({ tag, attrs, children });

describe('langOf', () => {
  it('returns the canonical tag for a well-formed locale and null for a malformed one (well-formed, not checked as registered)', () => {
    expect(langOf('en-IN')).toBe('en-IN');
    expect(langOf('hi-in')).toBe('hi-IN');
    for (const bad of ['', 'en_IN', '123', 'en-', 'x', 'en IN']) expect(langOf(bad), bad).toBeNull();
  });

  it('never returns a tag it would not accept again (property)', () => {
    fc.assert(fc.property(fc.string({ maxLength: 12 }), (s) => {
      const tag = langOf(s);
      return tag === null || langOf(tag) === tag;
    }));
  });
});

describe('headingOf', () => {
  it('finds the level-1 heading, or the heading a review draws, and ignores other levels', () => {
    expect(headingOf(t('div', {}, [t('ss-heading', { level: '2', text: 'Not me' }), t('ss-heading', { level: '1', text: 'How many nights?' })]))).toBe('How many nights?');
    expect(headingOf(t('div', {}, [t('ss-review', { heading: 'Check everything' })]))).toBe('Check everything');
    expect(headingOf(t('div', {}, [t('ss-heading', { level: '2', text: 'x' })]))).toBeNull();
  });
});

describe('titleOf', () => {
  it('joins the screen heading and the site with the copy join, and drops what is empty', () => {
    expect(titleOf('Check everything', 'Seabreeze Hotel', ' – ')).toBe('Check everything – Seabreeze Hotel');
    expect(titleOf(null, 'Seabreeze Hotel', ' – ')).toBe('Seabreeze Hotel');
    expect(titleOf('Booked', '', ' – ')).toBe('Booked');
    expect(titleOf('Same', 'Same', ' – ')).toBe('Same');
  });

  it('always names the screen when it has a heading, and is empty only when both parts are (property)', () => {
    fc.assert(fc.property(fc.string({ maxLength: 20 }), fc.string({ maxLength: 20 }), (h, s) => {
      const title = titleOf(h, s, ' – ');
      return (h.trim() === '' ? true : title.startsWith(h.trim())) && ((title === '') === (h.trim() === '' && s.trim() === ''));
    }));
  });
});

describe('setPageMeta, captureMeta, restoreMeta', () => {
  it('sets the language and the title, and "Show original" puts both back (property)', () => {
    fc.assert(fc.property(fc.string({ maxLength: 8 }), fc.string({ maxLength: 20 }), fc.string({ minLength: 1, maxLength: 20 }), (lang, title, next) => {
      const doc = fakeDoc(lang, title);
      const saved = captureMeta(doc);
      setPageMeta(doc, { lang: 'hi-IN', title: next });
      const during = [doc.documentElement.lang, doc.title];
      restoreMeta(doc, saved);
      return during[0] === 'hi-IN' && during[1] === next && doc.documentElement.lang === lang && doc.title === title;
    }));
  });

  it('leaves the language alone when none is given, and the title alone when it is empty', () => {
    const doc = fakeDoc('en-IN', 'Original');
    setPageMeta(doc, { lang: null, title: '' });
    setPageMeta(doc, { lang: '' });
    expect([doc.documentElement.lang, doc.title]).toEqual(['en-IN', 'Original']);
  });
});
