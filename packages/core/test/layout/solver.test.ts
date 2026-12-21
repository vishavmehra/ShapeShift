// PR-04 (never exceeds the chunk limit), PR-05 (target size monotonic in b), PR-06 (deterministic),
// plus the structural promises of technical-doc §5.3: only catalog components (I1), every field
// shown once and in order (I6), copy keys and bindings only (I4).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import canonicalize from 'canonicalize';
import { CARDS_MAX, CHUNK_LIMIT_FEW, TARGET_SIZES_PX } from '../../src/config/thresholds';
import { solve } from '../../src/layout/solver';
import type { SolveInput, Solved } from '../../src/layout/spec';
import { PRESET_IDS, type ScreenPlan } from '../../src/types';
import { profileArb } from '../derive/arbitraries';
import { derive } from '../../src/derive/derive';
import { FULL_CATALOG, catalogOf, derivedFor, field, stepArb, stepOf, viewportArb } from './fixtures';

const VIEWPORT = 800; // test data only

const ok = (input: SolveInput): Solved => {
  const r = solve(input);
  if (!r.ok) throw new Error(`solve failed: ${r.reason} ${r.detail ?? ''}`);
  return r.value;
};
const props = (n: object): Record<string, unknown> => n as Record<string, unknown>;
const fieldNodes = (p: ScreenPlan) => p.nodes.filter((n) => n.bind?.field !== undefined);
const COPY_KEY = /^[a-z][a-zA-Z0-9_.]+$/;
const BINDING = /^\$(data|flow|item|hidden)(\.[A-Za-z0-9_]+)+$/;
const TEXT_PROPS = ['text', 'label', 'legend', 'hint'] as const;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
/** The plan hash input of api-contracts §5: canonical JSON without `source`. */
const hashInput = (p: ScreenPlan): string => canonicalize({ ...p, source: undefined }) ?? '';

describe('PR-04 chunk limit is never exceeded', () => {
  it('for any step, profile and viewport', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const derived = derive(profile);
        const { plans } = ok({ step, derived, catalog: FULL_CATALOG, viewportHeightPx });
        const k = derived.ability.chunkLimit ?? Number.POSITIVE_INFINITY; // null: no limit
        for (const p of plans) expect(fieldNodes(p).length).toBeLessThanOrEqual(k);
      }),
      { numRuns: 500 },
    );
  });

  it('one-step shows one field per screen; large mode at most CHUNK_LIMIT_FEW', () => {
    const step = stepOf([0, 1, 2, 3, 4].map((i) => field(i, 'text')));
    const one = ok({ step, derived: derivedFor('one-step', 150), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    expect(one.plans.map((p) => fieldNodes(p).length)).toEqual([1, 1, 1, 1, 1]);
    const few = ok({ step, derived: derivedFor('large-simple', 150), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    expect(few.plans.every((p) => fieldNodes(p).length <= CHUNK_LIMIT_FEW)).toBe(true);
    expect(few.plans.length).toBe(2);
  });

  it('lean is not split when it fits one screen', () => {
    const step = stepOf([0, 1, 2, 3].map((i) => field(i, 'text')));
    const lean = ok({ step, derived: derivedFor('keyboard-fast', 150), catalog: FULL_CATALOG, viewportHeightPx: 2400 });
    expect(lean.plans).toHaveLength(1);
  });
});

describe('PR-05 target size is monotonic in b', () => {
  const sizeAt = (preset: (typeof PRESET_IDS)[number], b: number, errorRate: number, vp: number): number =>
    ok({ step: stepOf([field(0, 'text')]), derived: derivedFor(preset, b, errorRate), catalog: FULL_CATALOG, viewportHeightPx: vp }).targetPx;

  it('a larger b never gives a smaller target', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PRESET_IDS),
        fc.double({ min: 0, max: 1, noNaN: true }),
        viewportArb,
        fc.double({ min: 0, max: 2000, noNaN: true }),
        fc.double({ min: 0, max: 2000, noNaN: true }),
        (preset, e, vp, x, y) => {
          const [lo, hi] = x <= y ? [x, y] : [y, x];
          expect(sizeAt(preset, hi, e, vp)).toBeGreaterThanOrEqual(sizeAt(preset, lo, e, vp));
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('a b sweep is non-decreasing and actually moves through sizes', () => {
    const sweep = Array.from({ length: 201 }, (_, i) => sizeAt('large-simple', i * 10, 0.04, 844));
    expect(sweep).toEqual([...sweep].sort((p, q) => p - q));
    expect(new Set(sweep).size).toBeGreaterThanOrEqual(3);
  });

  it('never goes below the size derive asked for, and stays on the allowed sizes', () => {
    fc.assert(
      fc.property(profileArb, viewportArb, (profile, vp) => {
        const derived = derive(profile);
        const t = ok({ step: stepOf([]), derived, catalog: FULL_CATALOG, viewportHeightPx: vp }).targetPx;
        expect(t).toBeGreaterThanOrEqual(derived.tokens.targetPx);
        expect([derived.tokens.targetPx, ...TARGET_SIZES_PX]).toContain(t);
      }),
    );
  });
});

describe('PR-06 deterministic', () => {
  it('equal inputs give byte-identical plans and the same plan hash', async () => {
    const inputs = fc.sample(fc.tuple(stepArb(), profileArb, viewportArb), 40);
    for (const [step, profile, viewportHeightPx] of inputs) {
      const make = (): SolveInput => ({ step: structuredClone(step), derived: derive(structuredClone(profile)), catalog: FULL_CATALOG, viewportHeightPx });
      const a = ok(make());
      const b = ok(make());
      expect(b).toEqual(a);
      expect(await sha256(a.plans.map(hashInput).join('\n'))).toBe(await sha256(b.plans.map(hashInput).join('\n')));
    }
  });

  it('does not mutate its input', () => {
    const input: SolveInput = {
      step: stepOf([field(0, 'text'), field(1, 'choice', 6)]),
      derived: derivedFor('large-simple', 300),
      catalog: FULL_CATALOG,
      viewportHeightPx: VIEWPORT,
    };
    const before = JSON.stringify(input.step) + JSON.stringify(input.derived);
    solve(input);
    expect(JSON.stringify(input.step) + JSON.stringify(input.derived)).toBe(before);
  });

  it('`source` changes the plan but not its hash input', () => {
    const base = { step: stepOf([field(0, 'date')]), derived: derivedFor('one-step', 200), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT };
    const live = ok(base).plans[0] as ScreenPlan;
    const shipped = ok({ ...base, source: 'shipped' }).plans[0] as ScreenPlan;
    expect([live.source, shipped.source]).toEqual(['live', 'shipped']);
    expect(hashInput(live)).toBe(hashInput(shipped));
  });
});

describe('structure of every plan (I1, I4, I6)', () => {
  it('uses only listed components, keeps every field once in order, and holds only keys and bindings', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const derived = derive(profile);
        const { plans } = ok({ step, derived, catalog: FULL_CATALOG, viewportHeightPx });
        const names = plans.flatMap((p) => fieldNodes(p).map((n) => n.bind?.field));
        expect(names).toEqual(step.fields.map((f) => f.name));
        for (const p of plans) {
          expect(p.class).toBe(derived.classId);
          expect(p.step).toBe(step.step);
          expect(p.nodes[0]).toMatchObject({ c: 'ss-heading', level: 1, text: step.title });
          expect(p.nodes[p.nodes.length - 1]?.c).toBe('ss-button');
          for (const n of p.nodes) {
            expect(FULL_CATALOG.components.has(n.c)).toBe(true);
            const v = props(n);
            for (const k of TEXT_PROPS) if (v[k] !== undefined) expect(v[k]).toMatch(COPY_KEY);
            for (const k of ['items_from', 'count'] as const) if (v[k] !== undefined) expect(v[k]).toMatch(BINDING);
            if (n.bind?.action !== undefined) expect(n.bind.action).toMatch(BINDING);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it('the last screen carries the submit button and earlier ones the advance button', () => {
    const step = stepOf([0, 1, 2, 3].map((i) => field(i, 'text')));
    const { plans } = ok({ step, derived: derivedFor('one-step', 200), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    const buttons = plans.map((p) => p.nodes[p.nodes.length - 1]);
    expect(buttons.slice(0, -1).every((b) => props(b ?? {})['label'] === step.advance.label)).toBe(true);
    expect(props(buttons[buttons.length - 1] ?? {})['label']).toBe(step.submit.label);
  });

  it('a step with no fields is one screen with heading and button', () => {
    const { plans } = ok({ step: stepOf([]), derived: derivedFor('one-step', 200), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-button']);
  });
});

describe('component choice', () => {
  const room = stepOf([field(0, 'choice', 8)]);
  const run = (preset: (typeof PRESET_IDS)[number], cat = FULL_CATALOG) =>
    solve({ step: room, derived: derivedFor(preset, 200), catalog: cat, viewportHeightPx: VIEWPORT });

  it('cards limit to CARDS_MAX with a "more" control when many options', () => {
    const r = run('large-simple');
    expect(r.ok && r.value.plans[0]?.nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-choice-cards', 'ss-more-details', 'ss-button']);
    expect(r.ok && r.value.plans[0]?.nodes[1]?.limit).toBe(CARDS_MAX);
  });

  it('lean uses a list with every option and no limit', () => {
    const r = run('keyboard-fast');
    const node = r.ok ? r.value.plans[0]?.nodes[1] : undefined;
    expect(node?.c).toBe('ss-choice-list');
    expect(node?.limit).toBeUndefined();
  });

  it('never hides options: without a "more" component cards fall back to the list', () => {
    const noMore = catalogOf(...[...FULL_CATALOG.components].filter((c) => c !== 'ss-more-details'));
    const r = run('large-simple', noMore);
    expect(r.ok && r.value.plans[0]?.nodes[1]?.c).toBe('ss-choice-list');
  });

  it('few options stay as plain cards', () => {
    const r = solve({ step: stepOf([field(0, 'choice', CARDS_MAX)]), derived: derivedFor('one-step', 200), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    expect(r.ok && r.value.plans[0]?.nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-choice-cards', 'ss-button']);
  });

  it('treats a component the catalog does not list as unavailable', () => {
    const r = solve({ step: stepOf([field(0, 'date')]), derived: derivedFor('large-simple', 200), catalog: catalogOf('ss-heading', 'ss-button'), viewportHeightPx: VIEWPORT });
    expect(r).toEqual({ ok: false, reason: 'no-component', detail: 'ss-date' });
    expect(solve({ step: room, derived: derivedFor('large-simple', 200), catalog: catalogOf('ss-heading', 'ss-button'), viewportHeightPx: VIEWPORT }).ok).toBe(false);
    expect(solve({ step: stepOf([]), derived: derivedFor('large-simple', 200), catalog: catalogOf('ss-button'), viewportHeightPx: VIEWPORT })).toMatchObject({ ok: false, reason: 'no-component' });
  });

  it('rejects a choice with no ChoiceSpec and a bad viewport', () => {
    const broken = stepOf([{ ...field(0, 'text'), kind: 'choice' as const }]);
    expect(solve({ step: broken, derived: derivedFor(undefined, 200), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT })).toMatchObject({ ok: false, reason: 'bad-spec' });
    for (const vp of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(solve({ step: room, derived: derivedFor(undefined, 200), catalog: FULL_CATALOG, viewportHeightPx: vp })).toEqual({ ok: false, reason: 'bad-viewport' });
    }
  });
});
