// A copy table for each language of the visitor (shell/copy-tables.ts, prepare.ts, boot-site.ts): Hindi where there
// is a table, the site's own words where there is not, and never a copy key on screen (B11).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCopyTables } from '../../src/shell/copy-tables';
import type { CopyKey, CopyTableFile } from '../../src/types';
import { hotelCopyFile, makeSite } from './fake-site';

const hiOf = (path: string): CopyTableFile => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as CopyTableFile;
/** A Hindi file that translates one key and leaves the rest to the base wording. */
const tiny = (extra: Record<string, unknown> = {}): CopyTableFile =>
  ({ meta: { locale: 'hi-IN', version: 1, reviewedBy: 'pending' }, 'step.dates.title.plain': { text: 'आपके आने का दिन' }, ...extra }) as unknown as CopyTableFile;
const text = (t: { for(l: string): { entries: ReadonlyMap<string, { text: string }> } }, locale: string, key: string): string | undefined => t.for(locale).entries.get(key)?.text;

describe('buildCopyTables', () => {
  const built = buildCopyTables(hotelCopyFile, { hi: tiny() });
  if (!built.ok) throw new Error('did not build');

  it('hi-IN gives the Hindi words where there are some, the base words for every other key, and the base for en-IN and fr-FR', () => {
    expect(text(built, 'hi-IN', 'step.dates.title.plain')).toBe('आपके आने का दिन');
    expect(text(built, 'hi-IN', 'step.dates.hint')).toBe('For example, 14 March'); // no Hindi for this key: the base wording, not the key
    expect(text(built, 'en-IN', 'step.dates.title.plain')).toBe('Your arrival day');
    expect(text(built, 'fr-FR', 'step.dates.title.plain')).toBe('Your arrival day');
    expect(built.languages).toEqual(['hi']);
    expect(built.for('hi-IN').meta.locale).toBe('hi-IN');
  });

  it('base wording that stands in is marked with its own language and counted; the language\'s own words carry no mark (F-04, WCAG 3.1.2)', () => {
    expect(built.for('hi-IN').entries.get('step.dates.hint' as CopyKey)?.lang).toBe(hotelCopyFile.meta.locale);
    expect(built.for('hi-IN').entries.get('step.dates.title.plain' as CopyKey)?.lang).toBeUndefined();
    expect(built.missing('hi-IN')).toBeGreaterThan(0);
    expect(built.missing('en-IN')).toBe(0);
    expect(built.for('en-IN').entries.get('step.dates.hint' as CopyKey)?.lang).toBeUndefined();
  });

  it('a language table that does not build, or is filed under the wrong language, is left out: the base stands', () => {
    const broken = tiny({ 'confirm.book_room.heading': { text: 'बुक करें?' } }); // commitment copy without noModel
    expect(buildCopyTables(hotelCopyFile, { hi: broken }).ok).toBe(true);
    const out = buildCopyTables(hotelCopyFile, { hi: broken });
    expect(out.ok && out.languages).toEqual([]);
    const wrong = buildCopyTables(hotelCopyFile, { hi: { ...tiny(), meta: { locale: 'fr-FR', version: 1 } } as unknown as CopyTableFile });
    expect(wrong.ok && wrong.languages).toEqual([]);
  });

  it('the real Hindi tables build over the hotel table with nothing left to a key', () => {
    const core = hiOf('../../src/copy/hi.json');
    const site = hiOf('../../../../sites/hotel/copy/hi.json');
    const { meta, ...own } = site as unknown as { meta: unknown } & Record<string, unknown>;
    const merged = { ...core, ...own, meta } as unknown as CopyTableFile;
    const out = buildCopyTables(hotelCopyFile, { hi: merged });
    expect(out.ok && out.languages).toEqual(['hi']);
    if (out.ok) expect(out.for('hi-IN').entries.size).toBe(out.for('en-IN').entries.size); // the same keys, in two languages
  });
});

describe('the shell reads in the visitor\'s language', () => {
  it('screens and the dialog words follow the mode\'s locale; a missing Hindi table shows English, never a key', async () => {
    const t = await makeSite({ options: { copyFiles: { hi: tiny() }, siteLocale: 'hi-IN' } });
    expect(t.site.locale()).toBe('hi-IN');
    const said = t.surface.last.io.text('step.dates.title.plain');
    expect(String(said)).toBe('आपके आने का दिन');
    expect(String(t.surface.last.io.text('step.dates.hint'))).toBe('For example, 14 March');
    const english = await makeSite({ options: { copyFiles: { hi: tiny() } } });
    expect(String(english.surface.last.io.text('step.dates.title.plain'))).toBe('Your arrival day');
  });
});
