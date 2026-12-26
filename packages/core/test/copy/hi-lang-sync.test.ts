/**
 * The catalog's own words follow the screen's language (roadmap T-628). A screen drawn in hi-IN must
 * bring the Hindi "Day / Month / Year" and "Decrease / Increase" words, and the one a screen drawn in
 * en-IN the English ones, from the SAME table the screen's text comes from (D-54, WCAG 3.1.2).
 * shell/dom-surface.ts does this on every show():
 *   copy = copyFor(tokens.locale); setCatalogCopy({ meta: copy.meta, ...Object.fromEntries(copy.entries) })
 * That function is browser-only; this test runs its exact expression on the real tables, so a table that
 * would not carry the catalog's words (a key missing in Hindi, a table that does not build and so leaves
 * English standing) fails here without a browser. The browser half is tests/e2e/hindi-persona.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { catalogLocale, copyText, onCatalogCopyChange, setCatalogCopy } from '../../src/catalog/catalog-copy';
import { buildCopyTables } from '../../src/shell/copy-tables';
import type { CopyTableFile } from '../../src/types';

const read = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, unknown>;
const merged = (core: string, site: string): CopyTableFile => ({ ...read(core), ...read(site) }) as unknown as CopyTableFile;

const en = merged('../../src/copy/en.json', '../../../../sites/hotel/copy/en.json');
const hi = merged('../../src/copy/hi.json', '../../../../sites/hotel/copy/hi.json');
const built = buildCopyTables(en, { hi });
if (!built.ok) throw new Error('the tables did not build');
const tables = built;

/** What dom-surface.ts does when a screen is shown in `locale`. */
function syncFor(locale: string): void {
  const copy = tables.for(locale);
  setCatalogCopy({ meta: copy.meta, ...Object.fromEntries(copy.entries) });
}

afterEach(() => setCatalogCopy(read('../../src/copy/en.json'))); // the catalog starts in English for the next test file

describe('screen language to the catalog words', () => {
  it('the Hindi table is in use for hi-IN (a table that failed to build would leave English standing without a sound)', () => {
    expect(tables.languages).toEqual(['hi']);
    expect(tables.for('hi-IN').meta.locale).toBe('hi-IN');
    expect(tables.for('en-IN').meta.locale).toBe('en-IN');
  });

  it('a screen in hi-IN brings the Hindi words of the date and the stepper', () => {
    syncFor('hi-IN');
    expect(catalogLocale()).toBe('hi-IN');
    expect([copyText('field.date.day'), copyText('field.date.month'), copyText('field.date.year')]).toEqual(['दिन', 'महीना', 'वर्ष']);
    expect(copyText('field.stepper.decrease')).toBe('घटाएँ');
    expect(copyText('field.stepper.increase')).toBe('बढ़ाएँ');
    expect(copyText('field.stepper.decrease.label', ['अतिथि'])).toMatch(/अतिथि/u); // the label is filled in, not left as a token
    expect(copyText('field.stepper.decrease.label', ['अतिथि'])).not.toContain('⟦');
  });

  it('the next screen in en-IN brings the English words back, and one in fr-FR (no table) the base words', () => {
    syncFor('hi-IN');
    syncFor('en-IN');
    expect(catalogLocale()).toBe('en-IN');
    expect(copyText('field.date.month')).toBe('Month');
    syncFor('hi-IN');
    syncFor('fr-FR');
    expect(copyText('field.date.month')).toBe('Month');
  });

  it('every word a component draws by itself has a Hindi row: no key shows on a Hindi screen', () => {
    const catalogKeys = Object.keys(read('../../src/copy/en.json')).filter((k) => /^(field|screen|more|help|undo|progress)\./u.test(k));
    expect(catalogKeys.length).toBeGreaterThan(10);
    syncFor('hi-IN');
    for (const key of catalogKeys) expect(copyText(key, ['x', 'x', 'x']), key).not.toBe(key);
  });

  it('a change of language tells the components to draw again, once per change', () => {
    let draws = 0;
    const stop = onCatalogCopyChange(() => (draws += 1));
    syncFor('hi-IN');
    syncFor('en-IN');
    stop();
    syncFor('hi-IN');
    expect(draws).toBe(2);
  });
});
