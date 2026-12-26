// Reads attest/build.json back for `sign`. The file is generated, but a hand edit or an old
// version must fail here, with the file name, rather than be signed.
import { readFileSync } from 'node:fs';
import type { AuditChecks, CatalogHash, PlanHash } from '../../core/src/types';
import type { BuildSet, PlanAudit, PlanEntry } from './build';
import { AUDIT_KIND, AUDIT_KIND_BROWSER } from './config';
import { CliError } from './errors';
import { MSG } from './messages';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isHash = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

function checksOf(x: unknown): AuditChecks | undefined {
  if (!isRecord(x) || !isRecord(x['axe'])) return undefined;
  const { violations, incomplete, rulesVersion } = x['axe'];
  const analytic = x['analytic'];
  if (!isCount(violations) || !isCount(incomplete) || typeof rulesVersion !== 'string' || rulesVersion.trim() === '') return undefined;
  if (analytic !== 'pass' && analytic !== 'fail') return undefined;
  return { axe: { violations, incomplete, rulesVersion }, analytic };
}

function auditOf(x: unknown): PlanAudit | undefined {
  if (!isRecord(x) || !Array.isArray(x['rules']) || !x['rules'].every((r) => typeof r === 'string')) return undefined;
  return { rules: x['rules'] as string[], ...(typeof x['error'] === 'string' ? { error: x['error'] } : {}) };
}

function entryOf(x: unknown): PlanEntry | undefined {
  if (!isRecord(x) || !isHash(x['planHash']) || typeof x['step'] !== 'string') return undefined;
  const checks = checksOf(x['checks']);
  if (checks === undefined || !Array.isArray(x['for']) || !x['for'].every((f) => typeof f === 'string')) return undefined;
  const audit = x['audit'] === undefined ? undefined : auditOf(x['audit']);
  if (x['audit'] !== undefined && audit === undefined) return undefined;
  return {
    planHash: x['planHash'] as PlanHash,
    step: x['step'],
    ...(isRecord(x['page']) ? { page: x['page'] as unknown as PlanEntry['page'] } : {}),
    checks,
    for: x['for'] as string[],
    ...(audit ? { audit } : {}),
  } as PlanEntry;
}

export function readBuildSet(path: string, label: string): BuildSet {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new CliError(MSG.noBuild(label));
  }
  if (!isRecord(raw) || raw['v'] !== 1 || (raw['audit'] !== AUDIT_KIND && raw['audit'] !== AUDIT_KIND_BROWSER) || typeof raw['site'] !== 'string' || !isHash(raw['catalogHash']) || !Array.isArray(raw['plans'])) {
    throw new CliError(MSG.badBuild(label));
  }
  const plans = raw['plans'].map(entryOf);
  if (plans.some((p) => p === undefined)) throw new CliError(MSG.badBuild(label));
  return { ...(raw as unknown as BuildSet), catalogHash: raw['catalogHash'] as CatalogHash, plans: plans as PlanEntry[] };
}
