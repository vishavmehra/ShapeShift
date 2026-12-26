// `shapeshift lint`: unique answer names and the vault size (gaps T-582; api-contracts section 3 rule table, privacy.md 10D).
// Both rules are core's (`lintFlowGraph`, run by the loader that `lintFlows` calls first), so this proves they reach the shell's lint with a rule name
// and with the numbers they check. Positive and negative: the real hotel flow passes; each planted fault is named by its rule. No temp site, no process start.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { VAULT_MAX_FIELDS } from '../../core/src/config/thresholds';
import { lintFlows, type Finding } from '../src/lint';
import { loadContracts, type ContractSource } from '../src/site-files';
import { HOTEL } from './helpers';

type Field = Record<string, unknown>;
type Step = Record<string, unknown> & { id: string; kind: string; fields?: Field[] };
interface Graph {
  steps: Step[];
  [k: string]: unknown;
}

let source: ContractSource;
beforeAll(async () => {
  source = await loadContracts(HOTEL);
});

const hotel = (): Graph => JSON.parse(readFileSync(join(HOTEL, 'shapeshift-flows.json'), 'utf8')) as Graph;
const step = (g: Graph, id: string): Step => g.steps.find((s) => s.id === id) as Step;
const rules = (findings: readonly Finding[], rule: string): Finding[] => findings.filter((f) => f.rule === rule);
const vaultField = (name: string): Field => ({ name, vault: true, autocomplete: 'off' });
/** The hotel flow with `extra` more vault fields in its details step (it has 2) and `more` more in the guests step. */
const withVault = (extra: number, more = 0): Graph => {
  const g = hotel();
  const names = (n: number, tag: string): Field[] => Array.from({ length: n }, (_, i) => vaultField(`${tag}${i}`));
  step(g, 'guest_details').fields!.push(...names(extra, 'detail'));
  step(g, 'guests').fields!.push(...names(more, 'guest'));
  return g;
};

describe('lint: unique field names', () => {
  it('the real hotel flow answers every field once', () => {
    const r = lintFlows(hotel(), source);
    expect(rules(r.findings, 'unique-fields')).toEqual([]);
    expect(r.findings).toEqual([]);
  });

  it('a field answered in two collect steps is named, with both steps', () => {
    const g = hotel();
    (step(g, 'guests').fields as Field[])[0]!['name'] = 'checkIn'; // the dates step already answers checkIn
    const found = rules(lintFlows(g, source).findings, 'unique-fields');
    expect(found).toHaveLength(1);
    expect(found[0]!.detail).toContain('field checkIn is answered twice');
    expect(found[0]!.detail).toContain('guests');
  });

  it('a field twice inside one collect step is named too', () => {
    const g = hotel();
    (step(g, 'guest_details').fields as Field[])[1]!['name'] = 'guestName';
    const found = rules(lintFlows(g, source).findings, 'unique-fields');
    expect(found.map((f) => f.detail)).toEqual(['field guestName is answered twice (guest_details)']);
  });

  it('a choose step may not reuse a collect field either', () => {
    const g = hotel();
    step(g, 'choose_room')['field'] = 'nights';
    expect(rules(lintFlows(g, source).findings, 'unique-fields').map((f) => f.detail)).toEqual(['field nights is answered twice (choose_room)']);
  });
});

describe('lint: the vault may hold at most VAULT_MAX_FIELDS fields', () => {
  it('exactly the limit passes (the hotel has 2, so the limit is reached with the rest added)', () => {
    const g = withVault(VAULT_MAX_FIELDS - 2);
    const r = lintFlows(g, source);
    expect(rules(r.findings, 'vault')).toEqual([]);
    expect(g.steps.flatMap((s) => s.fields ?? []).filter((f) => 'vault' in f)).toHaveLength(VAULT_MAX_FIELDS);
  });

  it('one more, even in another step, is refused with the number it checks', () => {
    const g = withVault(VAULT_MAX_FIELDS - 2, 1);
    const found = rules(lintFlows(g, source).findings, 'vault');
    expect(found).toHaveLength(1);
    expect(found[0]!.detail).toBe(`more than ${VAULT_MAX_FIELDS} vault fields`);
  });

  it('the count is over the whole graph, not per step', () => {
    // Three steps with three vault fields each, plus the two of the details step, stay under the per-step schema limit (10) and over the graph limit.
    const g = hotel();
    for (const id of ['dates', 'nights', 'guests']) (step(g, id).fields as Field[]).push(...[0, 1, 2].map((i) => vaultField(`${id}Note${i}`)));
    const found = rules(lintFlows(g, source).findings, 'vault');
    expect(found).toHaveLength(1);
  });
});
