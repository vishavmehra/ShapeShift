// D-111 (SC 3.3.4): the review shows the guest's name and email, read from the vault on the device at
// render time only. The plan holds the field name `$vault.guestName`, never the value. The first
// property is the one that matters: a canary value put in the vault reaches the screen row and
// nothing else (not the plan, its hash input, any check result or any fault detail).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { checkPlan } from '../../src/compile/check-plan';
import type { PlanContext } from '../../src/compile/check-plan';
import { checkCompleteReview } from '../../src/compile/invariants/complete-review';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import { checkBindings } from '../../src/compile/invariants/typed-bindings';
import type { BindingContext } from '../../src/compile/invariants/typed-bindings';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import { visible } from '../../src/text/visible';
import type { CopyTableFile, ScreenNode, ScreenPlan, VaultReader } from '../../src/types';
import { glossary } from '../text/glossary';
import { actionMap, copyOf, node, planOf } from './fixtures';
import { realCatalog, schemaSet } from './schemas';
import { buildValidators } from '../../src/compile/validators-build';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.title': { text: 'Check your booking', noModel: true },
  'review.name': { text: 'Name', noModel: true },
  'review.email': { text: 'Email', noModel: true },
  'review.total': { text: 'Total', noModel: true },
  'step.note': { text: 'A note' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');
const copy = built.table;
const validators = buildValidators({ ...schemaSet, catalog: realCatalog() });

const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const line = (field: string, term = 'review.name', kind?: string) => ({ term, value: `$vault.${field}`, ...(kind === undefined ? {} : { kind }) });
const reviewOf = (...lines: object[]): ScreenNode => node({ c: 'ss-review', groups: [{ id: 'guest', lines }] });
const planWith = (...nodes: ScreenNode[]): ScreenPlan => planOf([h1, ...nodes], { step: 'review' });
const guest = planWith(reviewOf(line('guestName'), line('guestEmail', 'review.email')));

const reader = (values: Record<string, string>): VaultReader => ({ reveal: (k) => (Object.hasOwn(values, k) ? values[k] : undefined) });
const envFor = (vault?: VaultReader): RenderEnv => ({
  copy,
  glossary,
  locale: 'en-IN',
  data: createDataStore(),
  currencyOf: () => undefined,
  ...(vault === undefined ? {} : { vault }),
});

const bindings = (fields: readonly string[] | undefined): BindingContext => ({
  actions: actionMap(),
  intents: new Set<string>(),
  targets: new Map(),
  ...(fields === undefined ? {} : { vaultFields: new Set(fields) }),
});
/** `null`: the flow gave no list of vault fields at all. */
const ctx = (fields: readonly string[] | null = ['guestName', 'guestEmail']): PlanContext => ({
  catalog: catalogAllowlist(realCatalog()),
  bindings: bindings(fields ?? undefined),
  commitment: { step: undefined, routeOf: D34_ROUTE },
  copy: copyOf({ 'review.title': { text: 'x' }, 'review.name': { text: 'x' }, 'review.email': { text: 'x' }, 'review.total': { text: 'x' }, 'step.note': { text: 'x' } }),
  originalFields: [],
});
const check = (plan: unknown, fields?: readonly string[] | null) => checkPlan(plan, validators.plan, ctx(fields));
const details = (r: { ok: boolean; errors?: readonly { detail: string }[] }): string[] => (r.ok ? [] : (r.errors ?? []).map((e) => e.detail));

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
const shown = (t: Tree): string[] => all(t).flatMap((x) => [...Object.values(x.attrs), ...strings(x.props)]);
const rows = (t: Tree): { term: string; value: string }[] =>
  all(t).filter((x) => x.tag === 'ss-review').flatMap((r) => (r.props?.['groups'] as { lines: { term: string; value: string }[] }[]).flatMap((g) => g.lines));
const errorsOf = (plan: ScreenPlan, env: RenderEnv): string[] => {
  const r = renderPlan(plan, env);
  return r.ok ? [] : r.errors.map((e) => e.detail);
};

describe('the canary never leaves the review row (D-111)', () => {
  const canary = fc.string({ minLength: 1, maxLength: 40 }).map((s) => `cnry-${s}`);

  it('property: the vault value is on the screen in its rows, and in no plan, hash input, check result or fault', () => {
    fc.assert(
      fc.property(canary, canary, (name, email) => {
        const values = { guestName: name, guestEmail: email };
        const env = envFor(reader(values));
        const r = renderPlan(guest, env);
        if (!r.ok) return false;
        // On screen: exactly the two rows, each the value as written (hidden characters shown by code).
        const got = rows(r.value).map((x) => x.value);
        if (got.length !== 2 || got[0] !== visible(name) || got[1] !== visible(email)) return false;
        // Not anywhere else on the screen: the heading, the terms, the status.
        const elsewhere = shown(r.value).filter((s) => !got.includes(s));
        if (elsewhere.some((s) => s.includes(name) || s.includes(email))) return false;
        // Not in the plan, the text hashed for the audit record, or what the compiler says about it.
        const planText = JSON.stringify(guest);
        const verdicts = JSON.stringify([check(guest), check(planWith(reviewOf(line('guestName', 'review.total', 'price')))), check(guest, [])]);
        // Not in any fault: a stray vault path, a price, a missing reader, an unknown key.
        const faults = JSON.stringify([
          errorsOf(planWith(node({ c: 'ss-text-block', text: '$vault.guestName' })), env),
          errorsOf(planWith(reviewOf(line('guestName', 'review.total', 'price'))), env),
          errorsOf(planWith(reviewOf(line('guestName', 'no.such.key'))), env),
          errorsOf(guest, envFor()),
          errorsOf(planWith(reviewOf(line('missingField'))), env),
        ]);
        return [planText, verdicts, faults].every((t) => !t.includes(name) && !t.includes(email));
      }),
      { numRuns: 200 },
    );
  });

  it('the plan holds the field name only, so its JSON is the same whatever the vault holds', () => {
    const a = renderPlan(guest, envFor(reader({ guestName: 'A', guestEmail: 'a@x.test' })));
    const b = renderPlan(guest, envFor(reader({ guestName: 'B', guestEmail: 'b@x.test' })));
    expect(a.ok && b.ok).toBe(true);
    expect(JSON.stringify(guest)).toContain('$vault.guestName');
    expect(JSON.stringify(guest)).not.toMatch(/@x\.test/);
  });
});

describe('render: a vault value', () => {
  it('shows the value as written, with hidden characters by code, never cut and never reformatted', () => {
    const long = `${'long name '.repeat(60)}end`;
    const tricky = 'Asha\u202E Rao\u200B';
    const tree = (v: Record<string, string>) => {
      const r = renderPlan(guest, envFor(reader(v)));
      if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
      return rows(r.value).map((x) => x.value);
    };
    expect(tree({ guestName: long, guestEmail: 'a@b.test' })[0]).toBe(long);
    expect(tree({ guestName: tricky, guestEmail: 'a@b.test' })[0]).toBe('Asha[U+202E] Rao[U+200B]');
    // A guest called like a locked term or a date is shown as typed, not as the glossary or a date format.
    expect(tree({ guestName: 'T.nonRefundable', guestEmail: '2027-03-14' })).toEqual(['T.nonRefundable', '2027-03-14']);
  });

  it('fails closed, naming only the field, when there is no reader or no value', () => {
    expect(errorsOf(guest, envFor())).toEqual(['no vault value for guestName']);
    expect(errorsOf(guest, envFor(reader({ guestName: 'Asha' })))).toEqual(['no vault value for guestEmail']);
    expect(errorsOf(guest, envFor(reader({ guestName: '', guestEmail: 'a@b.test' })))).toEqual(['no vault value for guestName']);
  });

  it('refuses a vault path anywhere but a text review value', () => {
    const env = envFor(reader({ guestName: 'Asha', guestEmail: 'a@b.test' }));
    expect(errorsOf(planWith(reviewOf(line('guestName', 'review.total', 'price'))), env)).toEqual(['a vault value is not a price']);
    expect(errorsOf(planWith(reviewOf(line('guestName', 'review.total', 'total'))), env)).toEqual(['a vault value is not a price']);
    expect(errorsOf(planWith(node({ c: 'ss-text-block', text: '$vault.guestName' })), env)).toEqual(['a vault value is shown only in a review line']);
  });
});

describe('the plan schema and I1: $vault is a review value and nothing else', () => {
  const stray: ReadonlyArray<readonly [string, ScreenNode]> = [
    ['a text block', node({ c: 'ss-text-block', text: '$vault.guestName' })],
    ['a heading param', node({ c: 'ss-heading', level: 2, text: 'review.title', params: { P1: '$vault.guestName' } })],
    ['a review text', node({ c: 'ss-review', text: '$vault.guestName', groups: [] })],
    ['a review term', node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: '$vault.guestName', value: 'review.name' }] }] })],
    ['a group label', node({ c: 'ss-review', groups: [{ id: 'g', label: '$vault.guestName', lines: [{ term: 'review.name', value: 'review.email' }] }] })],
    ['a list source', node({ c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$vault.guestName', item: { title: '$item.name', lines: ['review.name'], button: 'review.name' } })],
    ['a button action', node({ c: 'ss-button', label: 'review.name', bind: { action: '$vault.guestName' } })],
  ];
  it.each(stray)('%s refuses it', (_n, bad) => {
    expect(check(planWith(bad)).ok).toBe(false);
  });

  it('accepts a single-segment vault key in a review value, and nothing else shaped like one', () => {
    expect(check(guest).ok).toBe(true);
    for (const v of ['$vault', '$vault.', '$vault.a.b', '$vault.1x', '$vault.has space', `$vault.${'k'.repeat(65)}`, '$Vault.guestName', '$vaults.guestName']) {
      expect(check(planWith(reviewOf({ term: 'review.name', value: v }))).ok, v).toBe(false);
    }
    expect(check(planWith(reviewOf({ term: 'review.name', value: `$vault.${'k'.repeat(64)}` })), ['k'.repeat(64)]).ok).toBe(true);
  });

  it('a stray vault path that got past the schema is still caught by I2', () => {
    const slip = planWith(node({ c: 'ss-text-block', text: '$vault.guestName' }));
    expect(details(checkBindings(slip, bindings(['guestName'])))).toEqual(['I2: node 1: vault binding outside a review value']);
  });
});

describe('I2: a vault value names a field the flow collects for the vault', () => {
  it('rejects an unknown field, and every field when the flow says it has none', () => {
    expect(details(check(planWith(reviewOf(line('nickname'))), ['guestName']))).toEqual(['I2: node 1: vault binding nickname is not a vault field of the flow']);
    expect(check(guest, []).ok).toBe(false);
    expect(check(guest, null).ok).toBe(false); // no list given: fail closed
  });

  it('rejects a vault value as a price or total', () => {
    expect(details(check(planWith(reviewOf(line('guestName', 'review.total', 'price')))))).toEqual(['I2: node 1: a vault value is not a price']);
    expect(check(planWith(reviewOf(line('guestName', 'review.total', 'total')))).ok).toBe(false);
    expect(check(planWith(reviewOf(line('guestName', 'review.name', 'text')))).ok).toBe(true);
  });
});

describe('I8: a vault line counts as showing that field', () => {
  const need = { reviewDetails: ['guestName', 'guestEmail'], priceFields: [] };
  it('passes with both lines and fails naming the one that is dropped', () => {
    expect(checkCompleteReview(guest, need).ok).toBe(true);
    const dropped = checkCompleteReview(planWith(reviewOf(line('guestName'))), need);
    expect(details(dropped)).toEqual(['I8: review is missing guestEmail']);
  });
});
