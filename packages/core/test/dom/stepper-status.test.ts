// B-054: what a stepper press says through the engine's one status line (dom/stepper-status.ts). The words are the
// copy key field.stepper.value; the binder is proven in a real page by tests/one-step/stepper-status.pw.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import en from '../../src/copy/en.json';
import hi from '../../src/copy/hi.json';
import { copyText } from '../../src/catalog/catalog-copy';
import { stepperSaid } from '../../src/dom/stepper-status';

const format = (label: string, value: string): string => copyText('field.stepper.value', [label, value]);

describe('stepperSaid', () => {
  it('says the label and the whole number, as the copy key words them', () => {
    expect(stepperSaid('Number of nights', '3', format)).toBe('Number of nights: 3');
    expect(stepperSaid('  Guests ', ' 0 ', format)).toBe('Guests: 0');
    expect(stepperSaid('Temperature', '-4', format)).toBe('Temperature: -4');
  });

  it.each([
    ['no label', '', '3'],
    ['a label of spaces', '   ', '3'],
    ['no value', 'Nights', ''],
    ['a value that is not a whole number', 'Nights', '2.5'],
    ['a value that is text', 'Nights', 'two'],
    ['a value with an exponent', 'Nights', '1e3'],
  ])('says nothing for %s (negative)', (_name, label, value) => {
    expect(stepperSaid(label, value, format)).toBeNull();
  });

  it('whatever it says holds the label and the number and nothing else (property)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,20}[A-Za-z]$/), fc.integer({ min: -9999, max: 9999 }), (label, n) => {
        expect(stepperSaid(label, String(n), format)).toBe(`${label}: ${n}`);
      }),
    );
  });

  it('hands the format only trimmed text, never the raw input', () => {
    const seen: string[] = [];
    stepperSaid('  Nights  ', ' 4 ', (l, v) => (seen.push(l, v), ''));
    expect(seen).toEqual(['Nights', '4']);
  });
});

describe('field.stepper.value', () => {
  const entry = (table: unknown): { text: string; params: string[] } => (table as Record<string, { text: string; params: string[] }>)['field.stepper.value'] as { text: string; params: string[] };

  it('is in the English and Hindi tables with the same two named values', () => {
    expect(entry(en).params).toEqual(['label', 'value']);
    expect(entry(hi).params).toEqual(['label', 'value']);
    for (const table of [en, hi]) expect(entry(table).text.match(/⟦[A-Z][0-9]+⟧/g)).toHaveLength(2);
  });
});
