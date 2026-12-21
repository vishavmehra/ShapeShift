// sites/hotel/shapeshift-spec.json (D-69) against the real flow, contracts and copy tables.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { hasCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

const file: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));

describe('the hotel site spec', () => {
  it('is valid, and complete for every step that has a screen, with every key in a copy table', () => {
    const r = loadSiteSpec(file, { graph: hotelGraph(), actions: hotelActions, hasCopy });
    expect(r.ok ? [] : r.errors.map((e) => e.detail)).toEqual([]);
  });
});
