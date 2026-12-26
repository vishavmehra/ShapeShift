// The signed audit records a site ships (`attest/records.json`, `attest/public-key.json`, written by
// `shapeshift sign`), as a lookup by planHash for the I5 gate (audit/gate.ts). PURE: core has no
// fetch (S1), so the caller hands in `readJson`; this file only checks and indexes what it returns.
// Fail-soft by design: a file that is missing, unreadable or not what the CLI writes gives `null`,
// and a null store means "no shipped record", so the gate runs the live audit. It never throws, and
// it trusts nothing it reads: signatures are verified later, by the gate, with these keys.
import canonicalize from 'canonicalize';
import { auditRecord } from '../compile/generated/validators.browser.generated';
import { hex } from '../compile/plan-hash';
import { AUDIT_RECORDS_VERSION } from '../types';
import type { AuditRecord, CatalogHash, PlanHash } from '../types';
import type { PublicKeys } from './attest';
import { CHROME_CONTRACT } from './chrome-contract';

export interface RecordStore {
  /** SHA-256(JCS(catalog.schema.json) + "\n" + CHROME_CONTRACT), the value every record of this site is bound to. */
  readonly catalogHash: CatalogHash;
  /** keyId to raw Ed25519 public key (base64), for `verifyAuditRecord` and `auditGate`. */
  readonly keys: PublicKeys;
  /** The shipped record for this exact plan, or undefined. Not verified here. */
  recordFor(plan: PlanHash): AuditRecord | undefined;
}

export interface RecordStoreDeps {
  /** One JSON file of the site's `attest/` folder by name (`records.json`, `public-key.json`); rejects when it cannot be read. */
  readonly readJson: (name: string) => Promise<unknown>;
  /** `catalog.schema.json`, already parsed: the same file the compiler loads. */
  readonly catalogSchema: unknown;
  readonly subtle?: SubtleCrypto;
}

export const RECORDS_FILE = 'records.json';
export const PUBLIC_KEY_FILE = 'public-key.json';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * catalogHash = SHA-256(JCS(parsed catalog.schema.json) + "\n" + CHROME_CONTRACT), lower-case hex: what `shapeshift build` writes into every
 * record (records file v2, F01 R2). The newline cannot occur in canonical JSON, so the schema text and the contract cannot be confused.
 */
export async function catalogHashOf(schema: unknown, subtle: SubtleCrypto = crypto.subtle): Promise<CatalogHash> {
  const text = canonicalize(schema);
  if (text === undefined) throw new Error('catalog schema is not JSON');
  return hex(await subtle.digest('SHA-256', new TextEncoder().encode(`${text}\n${CHROME_CONTRACT}`))) as CatalogHash;
}

function keysOf(file: unknown): PublicKeys | undefined {
  if (!isRecord(file) || file['v'] !== 1 || !isRecord(file['keys'])) return undefined;
  const entries = Object.entries(file['keys']).filter((e): e is [string, string] => typeof e[1] === 'string');
  return entries.length === 0 ? undefined : (Object.fromEntries(entries) as PublicKeys);
}

/** Well-formed records by planHash; the first of two with one hash wins. Anything else is left out. */
function indexOf(file: unknown): Map<string, AuditRecord> | undefined {
  // Only the current version: an older file's records were signed over another catalogHash and would never match (migrate/index.ts).
  if (!isRecord(file) || file['v'] !== AUDIT_RECORDS_VERSION || !Array.isArray(file['records'])) return undefined;
  const byPlan = new Map<string, AuditRecord>();
  for (const r of file['records'] as unknown[]) {
    if (!auditRecord(r)) continue;
    const record = r as AuditRecord;
    if (!byPlan.has(record.planHash)) byPlan.set(record.planHash, record);
  }
  return byPlan.size === 0 ? undefined : byPlan;
}

/** The store, or null when there is nothing usable: the caller then audits live. Never throws. */
export async function loadRecordStore(deps: RecordStoreDeps): Promise<RecordStore | null> {
  try {
    const [recordsFile, keyFile] = await Promise.all([deps.readJson(RECORDS_FILE), deps.readJson(PUBLIC_KEY_FILE)]);
    const keys = keysOf(keyFile);
    const byPlan = indexOf(recordsFile);
    if (keys === undefined || byPlan === undefined) return null;
    const catalogHash = await catalogHashOf(deps.catalogSchema, deps.subtle);
    return { catalogHash, keys, recordFor: (plan) => byPlan.get(plan) };
  } catch {
    return null;
  }
}
