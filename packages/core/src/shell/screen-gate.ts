// What the I5 gate (audit/gate.ts) is given for one screen: its plan hash, the catalog hash, the keys, and the signed
// record the site ships for exactly this plan, if there is one. A record skips the live audit only when its signature
// checks out (audit/gate.ts); no record, no store, or any doubt leaves the live audit to run (D-77). Pure, so it is
// tested without a DOM.
import type { PublicKeys } from '../audit/attest';
import type { GateInput } from '../audit/gate';
import type { RecordStore } from '../audit/record-store';
import type { CatalogHash, PlanHash } from '../types';

export interface GateSources {
  /** The records the site ships. Null or absent: none, so every screen is audited live. */
  readonly records?: RecordStore | null | undefined;
  /** Keys and catalog hash for a surface built without a store (tests, and sites that ship no records). */
  readonly keys?: PublicKeys | undefined;
  readonly catalogHash?: CatalogHash | undefined;
}

/** Marks a catalog hash nobody signed for: a record is never bound to it, so nothing is skipped. */
const UNSIGNED = 'unsigned' as CatalogHash;

export function gateFor(from: GateSources, plan: PlanHash): { readonly input: GateInput; readonly keys: PublicKeys } {
  const record = from.records?.recordFor(plan);
  return {
    input: { planHash: plan, catalogHash: from.records?.catalogHash ?? from.catalogHash ?? UNSIGNED, ...(record ? { record } : {}) },
    keys: from.records?.keys ?? from.keys ?? {},
  };
}
