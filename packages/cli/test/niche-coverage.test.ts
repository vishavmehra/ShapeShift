// The labels the build writes (build.ts, from the search's classes, bins and reference viewports) are the labels the shell looks up (core layout/niche.ts,
// shell/prepare.ts) and the labels the elite rung reads (core audit/next-elite.ts): one template, no gap for a visitor in any of the three modes at the default
// ability. T-664. Pure: no build, no browser.
import { describe, expect, it } from 'vitest';
import { nextElites } from '../../core/src/audit/next-elite';
import { binAbility } from '../../core/src/layout/ability-bins';
import { nicheLabel } from '../../core/src/layout/niche';
import type { BuildEntry } from '../../core/src/layout/niche';
import { deriveFor } from '../../core/src/shell/modes';
import { MODES, REFERENCE_VIEWPORTS } from '../src/config';
import { LAYOUT_GROUPS, SEARCH } from '../src/search/config';

const searchedClasses = LAYOUT_GROUPS.flatMap((g) => g.classes as readonly string[]);

describe('niche labels', () => {
  it.each(MODES)('a visitor in %s is in a searched class and a searched motor-slope bin', (mode) => {
    const d = deriveFor(mode);
    expect(searchedClasses).toContain(d.classId);
    expect(SEARCH.bBins as readonly number[]).toContain(binAbility(d.ability).bBin);
  });

  it('the label has the shape the shell and the build both name: <class>/b<bin>@<W>x<H>', () => {
    expect(nicheLabel('C3', 2, { width: 390, height: 844 })).toBe('C3/b2@390x844');
  });

  it('every label the build can write is read by the elite rung: the other bins of the class and window come back, nothing else', () => {
    for (const viewport of REFERENCE_VIEWPORTS) {
      for (const cls of searchedClasses) {
        const entries: BuildEntry[] = SEARCH.bBins.map((bin) => ({ planHash: `${cls}-${bin}`, step: 'dates', for: [nicheLabel(cls, bin, viewport)] }));
        const home = nicheLabel(cls, SEARCH.bBins[0] ?? 1, viewport);
        const found = nextElites(entries, 'dates', home, []);
        expect(found.map((f) => f.label).sort()).toEqual(SEARCH.bBins.slice(1).map((bin) => nicheLabel(cls, bin, viewport)).sort());
      }
    }
  });
});
