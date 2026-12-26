// Bug A-041b (D-156): lean showed "(optional)" on the required room list because the list node left
// `required` out (the catalog ends a legend with "(optional)" unless `required` is set). A required choice
// field must reach its list node as `required: true`; an optional one must leave the key off.
import { describe, expect, it } from 'vitest';
import { solve } from '../../src/layout/solver';
import type { FieldSpec } from '../../src/layout/spec';
import { PRESET_IDS } from '../../src/types';
import { FULL_CATALOG, catalogOf, derivedFor, field, stepOf } from './fixtures';

const VIEWPORT = 800; // test data only

const nodeOf = (f: FieldSpec, preset: (typeof PRESET_IDS)[number], cat = FULL_CATALOG) => {
  const r = solve({ step: stepOf([f]), derived: derivedFor(preset, 200), catalog: cat, viewportHeightPx: VIEWPORT });
  if (!r.ok) throw new Error(`solve failed: ${r.reason}`);
  return r.value.plans[0]?.nodes.find((n) => n.bind?.field === f.name);
};

describe('a choice list carries `required` from its field', () => {
  it('lean: a required choice is a required list', () => {
    const n = nodeOf({ ...field(0, 'choice', 8), required: true }, 'keyboard-fast');
    expect(n?.c).toBe('ss-choice-list');
    expect(n?.required).toBe(true);
  });

  it('lean: an optional choice leaves the key off', () => {
    const n = nodeOf(field(0, 'choice', 8), 'keyboard-fast');
    expect(n?.c).toBe('ss-choice-list');
    expect(n && 'required' in n).toBe(false);
  });

  it('the list that stands in for cards (no "more" component) is required too', () => {
    const noMore = catalogOf(...[...FULL_CATALOG.components].filter((c) => c !== 'ss-more-details'));
    const n = nodeOf({ ...field(0, 'choice', 8), required: true }, 'large-simple', noMore);
    expect(n?.c).toBe('ss-choice-list');
    expect(n?.required).toBe(true);
  });

  it('every preset: whatever the component, `required` follows the field for lists', () => {
    for (const preset of PRESET_IDS) {
      const n = nodeOf({ ...field(0, 'choice', 8), required: true }, preset);
      if (n?.c === 'ss-choice-list') expect(n.required).toBe(true);
    }
  });
});
