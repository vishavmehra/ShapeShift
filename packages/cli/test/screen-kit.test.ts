// Which screens the lean search varies (core's modeScreens) and what spec each is laid out as: a plain step as itself, a run as far as
// it fits ONE page. Pure: no browser, no build.
import { beforeAll, describe, expect, it } from 'vitest';
import { deriveFor } from '../../core/src/shell/modes';
import type { Mode } from '../../core/src/shell/modes';
import type { CopyKey, Derived } from '../../core/src/types';
import { prepareSite } from '../src/build-deps';
import type { Prepared } from '../src/build-deps';
import { REFERENCE_VIEWPORTS } from '../src/config';
import { kitFor, searchedScreens } from '../src/search/screen-kit';
import type { Searched } from '../src/search/screen-kit';
import { loadSite } from '../src/site-files';
import { HOTEL } from './helpers';

const VIEWPORT = REFERENCE_VIEWPORTS[0] ?? { width: 390, height: 844 };
const MODES_UNDER_TEST: readonly Mode[] = ['lean', 'large-simple', 'one-step'];

let prepared: Prepared;
beforeAll(async () => {
  prepared = prepareSite(await loadSite(HOTEL));
});

function screensIn(mode: Mode): { derived: Derived; byStep: ReadonlyMap<string, Searched> } {
  const deps = prepared.depsFor(VIEWPORT);
  const derived = deriveFor(mode);
  const got = searchedScreens(
    { graph: deps.graph, actions: deps.contracts, ...(deps.spec ? { copy: deps.spec } : {}), hasCopy: (k: CopyKey): boolean => deps.copy.entries.has(k) },
    derived,
  );
  if (!got.ok) throw new Error(got.errors.map((e) => e.detail).join('; '));
  return { derived, byStep: got.byStep };
}

describe('searched screens', () => {
  it('every mode has screens to search, and only single and run kinds are in the list', () => {
    for (const mode of MODES_UNDER_TEST) {
      const { byStep } = screensIn(mode);
      expect(byStep.size).toBeGreaterThan(0);
      for (const s of byStep.values()) expect(['single', 'run']).toContain(s.kind);
    }
  });

  it('a run names the steps it may take in, starting at its own step (a later step is also a screen: the shell skips it only when the run took it in)', () => {
    for (const mode of MODES_UNDER_TEST) {
      const { byStep } = screensIn(mode);
      for (const s of byStep.values()) {
        if (s.kind !== 'run') continue;
        expect(s.steps).toEqual(s.offer.ids);
        expect(s.offer.ids[0]).toBe(s.step);
        expect(s.offer.ids.length).toBeGreaterThan(1);
      }
    }
  });
});

describe('kitFor', () => {
  it('a plain step is laid out as its own spec, holding its own step', () => {
    for (const mode of MODES_UNDER_TEST) {
      const { derived, byStep } = screensIn(mode);
      for (const s of byStep.values()) {
        if (s.kind !== 'single') continue;
        const got = kitFor(s, derived, prepared.catalogView, VIEWPORT.height);
        expect(got.ok).toBe(true);
        if (got.ok) {
          expect(got.kit.count).toBe(1);
          expect(got.kit.ids).toEqual(s.steps);
          expect(got.kit.spec).toBe(s.spec);
        }
      }
    }
  });

  it('a run is laid out as far as one page holds: count matches the ids, and a merged page is a different spec from the first step alone', () => {
    let merged = 0;
    for (const mode of MODES_UNDER_TEST) {
      const { derived, byStep } = screensIn(mode);
      for (const s of byStep.values()) {
        if (s.kind !== 'run') continue;
        const got = kitFor(s, derived, prepared.catalogView, VIEWPORT.height);
        expect(got.ok).toBe(true);
        if (!got.ok) continue;
        expect(got.kit.ids).toHaveLength(got.kit.count);
        expect(got.kit.ids[0]).toBe(s.step);
        expect(got.kit.count).toBeLessThanOrEqual(s.offer.ids.length);
        if (got.kit.count > 1) {
          merged += 1;
          expect(got.kit.spec).not.toBe(s.spec);
        } else {
          expect(got.kit.spec).toBe(s.spec);
        }
      }
    }
    // The hotel's date, nights and guests questions lead into one read: at least one mode merges at least two of them on a phone.
    expect(merged).toBeGreaterThan(0);
  });

  it('one step at a time never offers a run', () => {
    const { byStep } = screensIn('one-step');
    for (const s of byStep.values()) expect(s.kind).toBe('single');
  });
});
