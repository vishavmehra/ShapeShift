// D-111 (SC 3.3.4): the hotel review shows the guest's name and email. The site spec names the vault
// field (`$vault.guestName`), the adapter and the solver pass it through, the compiler's checks (I2,
// I6, I8) accept it, and the screen reads the value from `Vault.reader()` at draw time. The real hotel
// flow, contracts, copy and spec, with one extra review group written here (the hotel's own lines are
// the site builder's). A canary put in the vault must reach the screen row and nothing else (R6).
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import type { PlanContext } from '../../src/compile/check-plan';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { createDataStore } from '../../src/data/store';
import { originalFields } from '../../src/flow/original-fields';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { FLOW_INTENTS, buildStepSpec } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile, PresetId, ScreenPlan } from '../../src/types';
import { reveal } from '../../src/vault/pii';
import { createVault } from '../../src/vault/vault';
import { derivedFor } from '../layout/fixtures';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';
import { engineCopy, hotelCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';
import { contracts } from '../../../../sites/hotel/backend/contracts.js';

// Test-only term keys: the hotel's own `review.name` / `review.email` are whole sentences with a token.
const EXTRA = { 'test.term.guestName': { text: 'Name' }, 'test.term.guestEmail': { text: 'Email' } };
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy, ...EXTRA } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
const { table } = built;
const hasCopy = (k: CopyKey): boolean => table.entries.has(k);

const graph = hotelGraph();
const baseSpec = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8')) as {
  review: { review: object[] };
};
const GUEST_GROUP = {
  id: 'guest_overlay',
  lines: [
    { term: 'test.term.guestName', value: '$vault.guestName' },
    { term: 'test.term.guestEmail', value: '$vault.guestEmail' },
  ],
};
const specWith = (...groups: object[]) => ({ ...baseSpec, review: { review: [...baseSpec.review.review, ...groups] } });

const bookDetails = (contracts as unknown as Record<string, { reviewDetails?: string[] }>)['book_room']?.reviewDetails ?? [];
const quote = hotelActions.find((a) => a.name === 'quote_stay');
const basis = (extra: readonly string[]) => ({
  reviewDetails: [...bookDetails, ...extra],
  aliases: { room: 'name', cancellation: 'cancellationTerm' },
  priceFields: priceFieldsOf(quote?.outputSchema as never),
});
const GUEST_FIELDS = ['guestName', 'guestEmail'] as const;

function plansFor(spec: unknown, preset: PresetId, vp: number): readonly ScreenPlan[] {
  const loaded = loadSiteSpec(spec, { graph, actions: hotelActions, hasCopy });
  if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
  const step = buildStepSpec('review', { graph, actions: hotelActions, copy: loaded.spec, hasCopy });
  if (!step.ok) throw new Error(step.errors.map((e) => e.detail).join('; '));
  const solved = solve({ step: step.spec, derived: derivedFor(preset, 200), catalog: LIVE_CATALOG, viewportHeightPx: vp });
  if (!solved.ok) throw new Error(`solve: ${solved.reason} ${solved.detail ?? ''}`);
  return solved.value.plans;
}

function verdict(plans: readonly ScreenPlan[], opts: { vaultFields?: readonly string[]; details?: readonly string[] }): string[] {
  const review = basis(opts.details ?? GUEST_FIELDS);
  const of = originalFields('review', { graph, actions: hotelActions, review });
  if (!of.ok) throw new Error(of.errors.map((e) => e.detail).join('; '));
  const step = graph.steps.find((s) => s.id === 'review');
  if (!step) throw new Error('hotel has no review step');
  const next = 'next' in step ? graph.steps.find((x) => x.id === step.next) : undefined;
  return plans.flatMap((p) => {
    const pc: PlanContext = {
      catalog: LIVE_CATALOG.components,
      bindings: {
        actions: new Map(hotelActions.map((a) => [a.name, a] as const)),
        intents: FLOW_INTENTS,
        targets: new Map(),
        ...(opts.vaultFields ? { vaultFields: new Set(opts.vaultFields) } : {}),
      },
      commitment: { step, ...(next ? { next } : {}), routeOf: D34_ROUTE },
      copy: table.entries,
      pages: plans,
      originalFields: of.fields,
      review,
    };
    const r = checkPlan(p, liveValidators.plan, pc);
    return r.ok ? [] : r.errors.map((e) => e.detail);
  });
}

describe('the hotel review with a guest group of vault lines', () => {
  it('the adapter passes $vault.<field> through to the plan as written, and only there', () => {
    // A tall review may split into pages (D-64): the lines are on some page, all of them present.
    const text = JSON.stringify(plansFor(specWith(GUEST_GROUP), 'large-simple', 844));
    expect(text).toContain('"$vault.guestName"');
    expect(text).toContain('"$vault.guestEmail"');
  });

  it.each(['screen-reader', 'large-simple', 'one-step'] as const)('%s: I1-I8 pass on every page, tall and short, when the flow names its vault fields', (preset) => {
    for (const vp of [844, 480]) {
      const plans = plansFor(specWith(GUEST_GROUP), preset, vp);
      expect(verdict(plans, { vaultFields: GUEST_FIELDS }), `${preset} ${vp}`).toEqual([]);
    }
  });

  it('I2 refuses the plan when the flow names no vault fields: the binding has no owner', () => {
    const plans = plansFor(specWith(GUEST_GROUP), 'large-simple', 844);
    expect(verdict(plans, {}).join('; ')).toMatch(/vault/i);
    expect(verdict(plans, { vaultFields: ['guestName'] }).join('; ')).toMatch(/guestEmail/);
  });

  it('I6 and I8 refuse a review that drops a guest line the confirmation lists (no hidden detail)', () => {
    const onlyName = { ...GUEST_GROUP, lines: GUEST_GROUP.lines.slice(0, 1) };
    const plans = plansFor(specWith(onlyName), 'large-simple', 844);
    expect(verdict(plans, { vaultFields: GUEST_FIELDS }).join('; ')).toMatch(/guestEmail/);
    expect(verdict(plans, { vaultFields: GUEST_FIELDS, details: ['guestName'] })).toEqual([]);
  });
});

// ---- drawing it, with the real vault -----------------------------------------------------------

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const rowsOf = (t: Tree): { term: string; value: string }[] =>
  all(t).filter((x) => x.tag === 'ss-review').flatMap((r) => (r.props?.['groups'] as { lines: { term: string; value: string }[] }[]).flatMap((g) => g.lines));

function envWith(reader: RenderEnv['vault']): RenderEnv {
  const data = createDataStore();
  data.put('quote_stay' as never, { roomCost: 5400, cleaningFee: 600, total: 6000, currency: 'INR', nights: 2, checkIn: '2027-02-01', guests: 2 });
  data.put('get_room_details' as never, { id: 'garden', name: 'Garden room', cancellationTerm: 'T.nonRefundable' });
  return { copy: table, glossary, locale: 'en-IN', data, currencyOf: (leaf) => (['roomCost', 'cleaningFee', 'total'].includes(leaf) ? 'INR' : undefined), ...(reader ? { vault: reader } : {}) };
}
const draw = (plans: readonly ScreenPlan[], env: RenderEnv): Tree[] =>
  plans.map((p) => {
    const r = renderPlan(p, env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return r.value;
  });
const guestRows = (trees: readonly Tree[]) => trees.flatMap(rowsOf).filter((r) => r.term === 'Name' || r.term === 'Email');

describe('drawn with Vault.reader()', () => {
  it('each row shows what the guest typed, the term beside it, and a cleared vault shows nothing', () => {
    const vault = createVault();
    vault.set('guestName', 'Asha Rao');
    vault.set('guestEmail', 'asha@example.com');
    const plans = plansFor(specWith(GUEST_GROUP), 'large-simple', 844);
    expect(guestRows(draw(plans, envWith(vault.reader(reveal))))).toEqual([
      { term: 'Name', value: 'Asha Rao' },
      { term: 'Email', value: 'asha@example.com' },
    ]);
    vault.clear();
    expect(() => draw(plans, envWith(vault.reader(reveal)))).toThrow(/no vault value for guestName/);
  });

  it('a canary in the vault is on the screen row and in no plan, no check result and no fault (property)', () => {
    const plans = plansFor(specWith(GUEST_GROUP), 'one-step', 844);
    const text = JSON.stringify(plans);
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{7,16}$/), (canary) => {
        const vault = createVault();
        vault.set('guestName', `Q${canary}`);
        vault.set('guestEmail', `${canary}@canary.test`);
        const rows = guestRows(draw(plans, envWith(vault.reader(reveal))));
        expect(rows.map((r) => r.value)).toEqual([`Q${canary}`, `${canary}@canary.test`]);
        const elsewhere = [text, JSON.stringify(verdict(plans, { vaultFields: GUEST_FIELDS })), JSON.stringify(verdict(plans, {}))].join('|');
        expect(elsewhere).not.toContain(canary);
        expect(JSON.stringify(vault.ref('guestName'))).not.toContain(canary);
      }),
      { numRuns: 100 },
    );
  });
});
