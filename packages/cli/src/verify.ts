// `shapeshift verify`: do the shipped records stand up, the way the browser will judge them? Every plan in
// attest/build.json needs a record of this catalog whose Ed25519 signature verifies with attest/public-key.json
// (core `verifyAuditRecord`, the browser's own check), and no record may name a plan the build lacks. It needs
// no key, so CI and owners run it on what is committed. A record that verifies but says "fail" is fine: the
// browser then runs its live audit; it is counted, not refused.
import { verifyAuditRecord } from '../../core/src/audit/attest';
import { AUDIT_RECORDS_VERSION } from '../../core/src/types';
import type { PublicKeys } from '../../core/src/audit/attest';
import * as validators from '../../core/src/compile/generated/validators.generated';
import type { AuditRecord } from '../../core/src/types';
import type { BuildSet } from './build';
import { CliError } from './errors';
import { VERIFY_MSG } from './messages-owner';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export interface RecordProblem {
  readonly planHash: string;
  readonly step: string;
  readonly problem: string;
}

export interface VerifyReport {
  readonly keyId: string;
  /** Plans whose record is present, of this catalog, and verifies. */
  readonly valid: number;
  /** Of those, the records that say pass: the browser shows these without a live audit. */
  readonly passing: number;
  readonly problems: readonly RecordProblem[];
}

export async function verifyAttest(set: BuildSet, recordsFile: unknown, keysFile: unknown, labels: { records: string; keys: string }): Promise<VerifyReport> {
  if (!isRecord(keysFile) || keysFile['v'] !== 1 || !isRecord(keysFile['keys']) || Object.keys(keysFile['keys']).length === 0) {
    throw new CliError(VERIFY_MSG.noKeys(labels.keys));
  }
  if (!isRecord(recordsFile) || recordsFile['v'] !== AUDIT_RECORDS_VERSION || !Array.isArray(recordsFile['records']) || typeof recordsFile['keyId'] !== 'string') {
    throw new CliError(VERIFY_MSG.noRecords(labels.records));
  }
  const keys = keysFile['keys'] as PublicKeys;
  const problems: RecordProblem[] = [];
  const byPlan = new Map<string, AuditRecord>();
  for (const r of recordsFile['records'] as unknown[]) {
    if (!validators.auditRecord(r)) {
      problems.push({ planHash: '-', step: '-', problem: VERIFY_MSG.invalid });
      continue;
    }
    const record = r as AuditRecord;
    if (!byPlan.has(record.planHash)) byPlan.set(record.planHash, record);
  }
  const known = new Set(set.plans.map((p) => p.planHash as string));
  for (const hash of byPlan.keys()) if (!known.has(hash)) problems.push({ planHash: hash, step: '-', problem: VERIFY_MSG.extra });
  let valid = 0;
  let passing = 0;
  for (const plan of set.plans) {
    const record = byPlan.get(plan.planHash);
    const fault = async (): Promise<string | undefined> => {
      if (record === undefined) return VERIFY_MSG.missing;
      if (record.catalogHash !== set.catalogHash) return VERIFY_MSG.stale;
      const outcome = await verifyAuditRecord(record, keys);
      if (outcome === 'unknown-key') return VERIFY_MSG.unknownKey;
      return outcome === 'valid' ? undefined : VERIFY_MSG.invalid;
    };
    const problem = await fault();
    if (problem !== undefined) problems.push({ planHash: plan.planHash, step: plan.step, problem });
    else {
      valid += 1;
      if (record?.result === 'pass') passing += 1;
    }
  }
  return { keyId: recordsFile['keyId'], valid, passing, problems };
}
