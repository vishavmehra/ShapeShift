/**
 * The catalog's own copy lookup (src/catalog/catalog-copy.ts): placeholders, the locale of the
 * active table, and change notification (D-54: one locale source for every component). Node, no DOM.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/copy/en.json';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile } from '../../src/types';
import { catalogLocale, copyText, onCatalogCopyChange, setCatalogCopy } from '../../src/catalog/catalog-copy';

afterEach(() => setCatalogCopy(en));

describe('copyText', () => {
  it('returns the text of a key and the key itself when it is missing', () => {
    expect(copyText('field.optional')).toBe('(optional)');
    expect(copyText('no.such.key')).toBe('no.such.key');
  });

  it('fills ⟦P1⟧ from params, wherever the locale puts it', () => {
    setCatalogCopy({
      meta: { locale: 'xx', version: 1 },
      a: { text: 'Decrease ⟦P1⟧' },
      b: { text: '⟦P1⟧ down' },
      c: { text: '⟦P1⟧ and ⟦P1⟧' },
      d: { text: '⟦P1⟧ then ⟦D2⟧' },
    });
    expect(copyText('a', ['Guests'])).toBe('Decrease Guests');
    expect(copyText('b', ['Guests'])).toBe('Guests down');
    expect(copyText('c', ['Guests'])).toBe('Guests and Guests');
    expect(copyText('d', ['one', 'two'])).toBe('one then two'); // i-th distinct token takes params[i]
  });

  it('leaves no token behind when a param is missing, and never parses the param', () => {
    setCatalogCopy({ meta: { locale: 'xx', version: 1 }, a: { text: 'Go ⟦P1⟧' } });
    expect(copyText('a')).toBe('Go ');
    expect(copyText('a', ['<b>x</b> ⟦P1⟧'])).toBe('Go <b>x</b> ⟦P1⟧'); // single pass: no re-expansion
  });

  it('ships the stepper label keys with the placeholder the fidelity tooling understands', () => {
    expect(copyText('field.stepper.decrease.label', ['Guests'])).toBe('Decrease Guests');
    expect(copyText('field.stepper.increase.label', ['Guests'])).toBe('Increase Guests');
  });
});

describe('catalogLocale', () => {
  it('is the meta.locale of the active table, and en without one', () => {
    expect(catalogLocale()).toBe('en-IN');
    setCatalogCopy({ meta: { locale: 'hi-IN', version: 1 } });
    expect(catalogLocale()).toBe('hi-IN');
    setCatalogCopy({});
    expect(catalogLocale()).toBe('en');
  });
});

describe('onCatalogCopyChange', () => {
  it('notifies on every table switch until unsubscribed', () => {
    const listener = vi.fn();
    const off = onCatalogCopyChange(listener);
    setCatalogCopy({ meta: { locale: 'hi-IN', version: 1 } });
    setCatalogCopy(en);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    setCatalogCopy({ meta: { locale: 'hi-IN', version: 1 } });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('calls a listener after the table has changed, and survives a listener that unsubscribes', () => {
    const seen: string[] = [];
    const off = onCatalogCopyChange(() => {
      seen.push(catalogLocale());
      off();
    });
    const other = vi.fn();
    onCatalogCopyChange(other);
    setCatalogCopy({ meta: { locale: 'hi-IN', version: 1 } });
    expect(seen).toEqual(['hi-IN']);
    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe('the English table', () => {
  it('passes the project copy checks (tokens match params, action keys carry boundTo)', () => {
    const built = buildCopyTable(en as unknown as CopyTableFile);
    expect(built.ok).toBe(true);
  });

  it('has the generic engine keys: action labels and "Part n of m" (D-64)', () => {
    expect(copyText('action.continue.label')).toBe('Continue');
    expect(copyText('action.change.label')).toBe('Change');
    expect(copyText('screen.part', ['2', '3'])).toBe('Part 2 of 3');
  });

  it('has every key the components ask for, each with text', () => {
    const keys = [
      'field.optional',
      'field.error.prefix',
      'field.date.day',
      'field.date.month',
      'field.date.year',
      'field.stepper.decrease',
      'field.stepper.increase',
      'field.stepper.decrease.label',
      'field.stepper.increase.label',
      'field.stepper.atMin',
      'field.stepper.atMax',
    ];
    for (const key of keys) expect(copyText(key), key).not.toBe(key);
  });
});
