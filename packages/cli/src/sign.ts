// `shapeshift sign`: an unsigned build set to signed AuditRecords (api-contracts 6). The signed
// message is exactly core's `signedBytes` (JCS of planHash, catalogHash, result, ts), so a record
// verifies in the browser with core's `verifyAuditRecord`. `result` is computed here from the
// checks, never read from the file: a record is "pass" only if axe found nothing, axe finished, and
// the analytic checks passed. A build-static set has none of that, so its records are "fail" and
// the signature stops anyone from upgrading them without the key.
import * as validators from '../../core/src/compile/generated/validators.generated';
import { checksPass } from '../../core/src/audit/checks';
import { signedBytes, verifyAuditRecord } from '../../core/src/audit/attest';
import type { PublicKeys } from '../../core/src/audit/attest';
import { AUDIT_RECORDS_VERSION } from '../../core/src/types';
import type { AuditRecord, AuditResult, Base64, IsoTimestamp } from '../../core/src/types';
import type { AuditKindName, BuildSet } from './build';
import { CliError } from './errors';
import { MSG } from './messages';
import type { Signer } from './keys';

export interface RecordFile {
  readonly v: typeof AUDIT_RECORDS_VERSION;
  readonly audit: AuditKindName;
  readonly site: string;
  readonly keyId: string;
  readonly records: readonly AuditRecord[];
}

export interface PublicKeyFile {
  readonly v: 1;
  /** keyId to raw public key: passes straight to `verifyAuditRecord`. */
  readonly keys: PublicKeys;
}

const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** `--ts` or SOURCE_DATE_EPOCH to the record timestamp. The clock is never read. */
export function timestampFrom(flag: string | undefined, epochSeconds: string | undefined): IsoTimestamp {
  if (flag !== undefined) {
    if (!TS.test(flag) || Number.isNaN(Date.parse(flag))) throw new CliError(MSG.badTs(flag));
    return flag as IsoTimestamp;
  }
  if (epochSeconds === undefined || !/^\d{1,12}$/.test(epochSeconds)) throw new CliError(MSG.noTs);
  return new Date(Number(epochSeconds) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') as IsoTimestamp;
}

export async function signSet(set: BuildSet, signer: Signer, ts: IsoTimestamp): Promise<{ records: RecordFile; keys: PublicKeyFile }> {
  const keys: PublicKeys = { [signer.keyId]: signer.publicKey as Base64 };
  const records: AuditRecord[] = [];
  for (const p of set.plans) {
    const result: AuditResult = checksPass(p.checks) ? 'pass' : 'fail';
    const message = { planHash: p.planHash, catalogHash: set.catalogHash, result, ts };
    // Key order is the schema's, so the written file is the same bytes every time.
    const record: AuditRecord = {
      planHash: p.planHash,
      catalogHash: set.catalogHash,
      result,
      checks: { axe: { violations: p.checks.axe.violations, incomplete: p.checks.axe.incomplete, rulesVersion: p.checks.axe.rulesVersion }, analytic: p.checks.analytic },
      ts,
      keyId: signer.keyId,
      sig: signer.sign(signedBytes(message)) as Base64,
    };
    if (!validators.auditRecord(record)) throw new CliError(MSG.recordSchema);
    if ((await verifyAuditRecord(record, keys)) !== 'valid') throw new CliError(MSG.selfCheck);
    records.push(record);
  }
  return { records: { v: AUDIT_RECORDS_VERSION, audit: set.audit, site: set.site, keyId: signer.keyId, records }, keys: { v: 1, keys } };
}
