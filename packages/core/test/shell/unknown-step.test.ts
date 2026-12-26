// T-741 (design-doc §6.2, flow graph driven): a site that ships signed layouts for some of its steps still shows every other step. The
// step the build did not search is laid out live, checked like any plan, and then goes to the I5 gate with no signed record, so it
// is audited live; a screen that fails the live audit is not shown. Nothing is ever shown unaudited. Real hotel, no browser.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { auditGate } from '../../src/audit/gate';
import { PUBLIC_KEY_FILE, RECORDS_FILE, catalogHashOf, loadRecordStore } from '../../src/audit/record-store';
import { planHash } from '../../src/compile/plan-hash';
import { initialState } from '../../src/flow/state';
import { deriveFor } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import { gateFor } from '../../src/shell/screen-gate';
import { AUDIT_RECORDS_VERSION } from '../../src/types';
import type { AuditChecks, FlowStep, ScreenPlan } from '../../src/types';
import { PASS, makeSigner } from '../audit/attest-helpers';
import { hotelGraph } from '../flow/hotel';
import { basis, spec } from '../flow/real-hotel';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';

const SCHEMA: unknown = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8'));
const lean = deriveFor('lean');
const state = initialState(hotelGraph());
const stepOf = (id: string): FlowStep => hotelGraph().steps.find((s) => s.id === id) as FlowStep;

/** Only `guests` is in the build; every other step is unknown to it. */
const build = (guests: readonly ScreenPlan[]) => (step: string): readonly ScreenPlan[] | undefined => (step === 'guests' ? guests : undefined);
const screens = (shipped?: (step: string, d: unknown) => readonly ScreenPlan[] | undefined) =>
  createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => 800, ...(shipped ? { shipped: shipped as never } : {}) });
const pagesOf = async (id: string, shipped?: Parameters<typeof screens>[0]): Promise<readonly ScreenPlan[]> => {
  const r = await screens(shipped)(stepOf(id), lean, state);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.pages;
};

/** A store whose one record is for a plan that is not the one under test (the build signed what it searched). */
async function storeOf(signedPlan: Awaited<ReturnType<typeof planHash>>) {
  const { keys, sign } = await makeSigner();
  const record = await sign(signedPlan, await catalogHashOf(SCHEMA));
  const files: Record<string, unknown> = {
    [RECORDS_FILE]: { v: AUDIT_RECORDS_VERSION, audit: 'browser-sandbox', site: 'hotel', keyId: 'ss-2026-12', records: [record] },
    [PUBLIC_KEY_FILE]: { v: 1, keys },
  };
  return loadRecordStore({ readJson: async (n) => files[n], catalogSchema: SCHEMA });
}

describe('a step the shipped build does not know (T-741)', () => {
  it('is laid out live while a step it does know takes the shipped pages', async () => {
    const searched = (await pagesOf('guests')).map((p) => ({ ...p, source: 'shipped' as const }));
    const pick = build(searched);
    expect((await pagesOf('guests', pick)).every((p) => p.source === 'shipped')).toBe(true);
    for (const id of ['dates', 'choose_room']) {
      const pages = await pagesOf(id, pick);
      expect(pages.length, id).toBeGreaterThan(0);
      expect(pages.every((p) => p.source === 'live'), id).toBe(true); // solved here, by the same solver, and checked (I1 to I8) before it came back
    }
  });

  it('then reaches the I5 gate with no signed record, so it is audited live and shown only if that audit passes', async () => {
    const [searched] = await pagesOf('guests');
    if (searched === undefined) throw new Error('no page');
    const records = await storeOf(await planHash(searched));
    expect(records).not.toBeNull();
    const [unknown] = await pagesOf('dates', build([searched]));
    if (unknown === undefined) throw new Error('no page');
    const hash = await planHash(unknown);
    expect(records?.recordFor(hash)).toBeUndefined(); // nobody signed it
    const live = vi.fn(async (): Promise<AuditChecks> => PASS);
    const gate = gateFor({ records }, hash);
    expect(await auditGate(gate.input, { keys: gate.keys, liveAudit: live })).toMatchObject({ ok: true, via: 'live' });
    expect(live).toHaveBeenCalledTimes(1);
  });

  it('is refused, not shown, when the live audit finds a violation or cannot run (fail closed)', async () => {
    const [unknown] = await pagesOf('dates', build([]));
    if (unknown === undefined) throw new Error('no page');
    const hash = await planHash(unknown);
    const gate = gateFor({ records: null }, hash);
    const failing = vi.fn(async (): Promise<AuditChecks> => ({ axe: { violations: 1, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' }));
    expect((await auditGate(gate.input, { keys: gate.keys, liveAudit: failing })).ok).toBe(false);
    const broken = vi.fn(async (): Promise<AuditChecks> => Promise.reject(new Error('frame did not load')));
    expect(await auditGate(gate.input, { keys: gate.keys, liveAudit: broken })).toMatchObject({ ok: false, via: 'none' });
  });
});
