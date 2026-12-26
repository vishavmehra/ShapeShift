// The teach-back entry of the site spec (flow.md S-12c): the one question before an irreversible action, as copy
// keys and one data path. Optional and additive, so the spec stays at version 1. Positive and negative cases against
// the schema on disk, the generated standalone validator the browser loads, the flow, the contracts and the copy
// table; then the real hotel file; then `prepareSite`, which hands the entry to the screens.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as generated from '../../src/compile/generated/validators.generated';
import { loadSiteSpec } from '../../src/flow/site-spec';
import type { SiteSpecContext, SpecValidator } from '../../src/flow/site-spec';
import { prepareSite } from '../../src/shell/prepare';
import type { CopyKey } from '../../src/types';
import { FakeHost } from '../ports/fake-dialog';
import { FakeSurface, siteOptions, specFile } from '../shell/fake-site';
import { hasCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';
import { validators } from '../compile/schemas';

const hotelSpecText = readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8');
type Json = Record<string, unknown>;
const hotelSpec = JSON.parse(hotelSpecText) as Json;
const ENTRY = hotelSpec['teachBack'] as Json;

const ctx = () => ({ graph: hotelGraph(), actions: hotelActions, hasCopy });
const base = (): Json => ({ version: 1 });
const withEntry = (entry: unknown): Json => ({ ...base(), teachBack: entry });
/** The whole hotel file with this entry: the cross-file rules also prove every screen step builds, so they need a full spec. */
const full = (e: unknown): Json => ({ ...hotelSpec, teachBack: e });
const entry = (over: Json = {}): Json => ({ ...ENTRY, ...over });
const errorsOf = (input: unknown, c: SiteSpecContext = ctx()): string => {
  const r = loadSiteSpec(input, c);
  return r.ok ? '' : r.errors.map((e) => e.detail).join(' | ');
};

const both: ReadonlyArray<readonly [string, SpecValidator]> = [
  ['schema on disk', validators.siteSpec as unknown as SpecValidator],
  ['generated standalone', generated.siteSpec as unknown as SpecValidator],
];

describe('site spec teachBack: shape (schema on disk and generated validator agree)', () => {
  for (const [which, validate] of both) {
    it(`accepts the hotel's entry, and a spec with none (${which})`, () => {
      expect(loadSiteSpec(withEntry(ENTRY), undefined, validate).ok).toBe(true);
      expect(loadSiteSpec(base(), undefined, validate)).toEqual({ ok: true, spec: base() });
    });

    it.each(['step', 'ask', 'again', 'againOne', 'explain', 'explainOne', 'fact', 'min', 'max'])(`refuses an entry with no %s (${which})`, (field) => {
      const rest = Object.fromEntries(Object.entries(ENTRY).filter(([k]) => k !== field));
      expect(loadSiteSpec(withEntry(rest), undefined, validate).ok).toBe(false);
    });

    it.each([
      ['a copy key that is words', { ask: 'How many nights?' }],
      ['a step that is not an id', { step: 'Review Step' }],
      ['a fact that is not a data path', { fact: 'quote_stay.nights' }],
      ['a fact with a model-style template', { fact: '${quote_stay.nights}' }],
      ['a minimum that is not whole', { min: 1.5 }],
      ['a negative minimum', { min: -1 }],
      ['a maximum of zero', { max: 0 }],
      ['a maximum past the limit', { max: 1001 }],
      ['an unknown key', { colour: 'red' }],
      ['a text where the key goes', { again: 7 }],
    ])(`refuses %s (${which})`, (_name, over) => {
      expect(loadSiteSpec(withEntry(entry(over)), undefined, validate).ok).toBe(false);
    });

    it(`refuses an entry that is not an object (${which})`, () => {
      for (const bad of [null, 'review', 3, [ENTRY]]) expect(loadSiteSpec(withEntry(bad), undefined, validate).ok).toBe(false);
    });
  }

  it('is additive: a version 1 file with no entry still loads and carries none', () => {
    const r = loadSiteSpec(base());
    expect(r.ok && r.spec.teachBack).toBeUndefined();
  });
});

describe('site spec teachBack: against the flow, the contracts and the copy table', () => {
  it('accepts the hotel entry', () => {
    expect(errorsOf(full(ENTRY))).toBe('');
  });

  it('refuses a step that is not a review step, and one that does not exist, naming the step', () => {
    expect(errorsOf(full(entry({ step: 'dates' })))).toMatch(/teachBack: step dates is not a review step/);
    expect(errorsOf(full(entry({ step: 'nowhere' })))).toMatch(/step nowhere is not a review step/);
  });

  it('refuses a fact read from something that is not an action', () => {
    expect(errorsOf(full(entry({ fact: '$data.no_such_action.nights' })))).toMatch(/teachBack: fact reads no_such_action, which is not an action/);
  });

  it('refuses a range that is upside down', () => {
    expect(errorsOf(full(entry({ min: 9, max: 3 })))).toMatch(/teachBack: min is above max/);
    expect(errorsOf(full(entry({ min: 3, max: 3 })))).toBe('');
  });

  it.each(['ask', 'again', 'againOne', 'explain', 'explainOne'])('refuses a %s key the copy table lacks, naming the role and the key and no text', (role) => {
    const message = errorsOf(full(entry({ [role]: 'no.such.key' })));
    expect(message).toMatch(new RegExp(`teachBack: ${role} key no\\.such\\.key is not in the copy table`));
  });

  it('trusts the keys when no copy table is given (the loader is also used on the file alone)', () => {
    const c = { graph: hotelGraph(), actions: hotelActions };
    expect(errorsOf(full(entry({ ask: 'no.such.key' })), c)).toBe('');
  });
});

describe('the hotel spec file', () => {
  it('has a teachBack entry that is a review step, the nights it will book, and five copy keys in the hotel table', () => {
    expect(ENTRY['step']).toBe('review');
    expect(ENTRY['fact']).toBe('$data.quote_stay.nights');
    for (const k of ['ask', 'again', 'againOne', 'explain', 'explainOne']) expect(hasCopy(ENTRY[k] as CopyKey)).toBe(true);
  });

  it('keeps the entry free of prose: only keys, one data path and two numbers', () => {
    expect(Object.keys(ENTRY).sort()).toEqual(['again', 'againOne', 'ask', 'explain', 'explainOne', 'fact', 'max', 'min', 'step']);
    expect(typeof ENTRY['min']).toBe('number');
    expect(typeof ENTRY['max']).toBe('number');
  });
});

describe('prepareSite: the entry reaches the screens', () => {
  const prepare = (over: Parameters<typeof siteOptions>[2] = { spec: specFile as never }) => prepareSite(siteOptions(new FakeSurface(), new FakeHost(), over));

  it('builds screens.teach from the spec file and returns the entry as prepared.teachBack', () => {
    const p = prepare();
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.teachBack).toEqual(ENTRY);
    expect(typeof p.screens.teach).toBe('function');
  });

  it('builds the question screen from it, in the three rounds (it passes the same checks as any screen)', () => {
    const p = prepare();
    if (!p.ok) throw new Error('prepare failed');
    for (const round of ['ask', 'again', 'explain'] as const) {
      const built = p.screens.teach?.(round, 3, { v: 1, classId: 'C3', structural: { chunking: 'one', choice: 'cards', nav: 'linear', modality: 'visual', scan: false }, tokens: { targetPx: 56, textScale: 1.25, contrast: 'normal', motion: 'full', spacing: 1, locale: 'en-IN', dir: 'ltr' }, ability: { fittsA: 200, fittsB: 150, errorRate: 0.05, chunkLimit: 1 } });
      expect(built?.ok, `${round}: ${built && !built.ok ? built.errors.map((e) => e.detail).join('; ') : ''}`).toBe(true);
    }
  });

  it('a spec with no entry and no override gives no question (negative)', () => {
    const noEntry = Object.fromEntries(Object.entries(specFile).filter(([k]) => k !== 'teachBack'));
    const p = prepare({ spec: noEntry });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.teachBack).toBeUndefined();
    expect(p.screens.teach).toBeUndefined();
  });

  it('what the files hand in wins over the spec file', () => {
    const own = { ...(ENTRY as object), max: 5 } as never;
    const p = prepare({ teachBack: own });
    expect(p.ok && p.teachBack).toEqual(own);
  });

  it('a spec whose entry names a missing copy key is refused by prepare, not on a visitor screen', () => {
    const p = prepare({ spec: { ...specFile, teachBack: entry({ explainOne: 'no.such.key' }) } });
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.errors.map((e) => e.detail).join(' ')).toMatch(/explainOne key no\.such\.key/);
  });
});
