// The page's language and title follow the screen (shell/page-meta.ts; WCAG 3.1.1, 2.4.2) and come back for Show original.
import { describe, expect, it } from 'vitest';
import type { Tree } from '../../src/compile/render/tree';
import { createPageMeta } from '../../src/shell/page-meta';
import type { CopyKey, CopyTable } from '../../src/types';

const doc = (lang: string, title: string): Document => ({ documentElement: { lang }, title }) as unknown as Document;
const tree = (h1: string): Tree => ({ tag: 'div', attrs: {}, children: [{ tag: 'ss-heading', attrs: { level: '1', text: h1 } }] }) as unknown as Tree;
const table = (locale: string, join?: string): CopyTable =>
  ({ meta: { locale }, entries: new Map(join === undefined ? [] : [['title.join' as CopyKey, { text: join }]]) }) as unknown as CopyTable;

describe('page meta', () => {
  it('sets the language of the copy and "heading - site", then restores the page\'s own values', () => {
    const d = doc('', 'Book a room');
    const meta = createPageMeta(d);
    meta.show(tree('Your stay'), table('en-IN', ' - '));
    expect(d.documentElement.lang).toBe('en-IN');
    expect(d.title).toBe('Your stay - Book a room');
    meta.show(tree('Check your booking'), table('hi-IN', ' - '));
    expect(d.documentElement.lang).toBe('hi-IN');
    expect(d.title).toBe('Check your booking - Book a room'); // always from the page's own title, never from the last screen's
    meta.restore();
    expect([d.documentElement.lang, d.title]).toEqual(['', 'Book a room']);
  });

  it('a copy table with no join key leaves the title alone (no invented words); a bad locale leaves the language alone', () => {
    const d = doc('en', 'Book a room');
    createPageMeta(d).show(tree('Your stay'), table('not a locale!'));
    expect([d.documentElement.lang, d.title]).toEqual(['en', 'Book a room']);
  });
});
