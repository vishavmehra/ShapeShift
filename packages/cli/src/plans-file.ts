// attest/plans.json: the plan bodies behind build.json's hashes (architecture.md section 9, "plans as templates bound at
// render"). Content-addressed: a key is the plan's own planHash, so a browser (or `verify`) takes a body, hashes it, and
// asks for the signed record of that hash. A body it cannot match to a hash it was given is never rendered. One body
// per hash, in the order of build.json, so the same set gives the same bytes. No clock, no path, no person.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planHash } from '../../core/src/compile/plan-hash';
import type { ScreenPlan } from '../../core/src/types';
import type { AuditJob, BuildSet } from './build';
import { ATTEST_DIR, PLANS_FILE, PLANS_FILE_VERSION } from './config';
import { writeJson } from './files';
import { PLANS_MSG } from './messages-owner';

export interface PlansFile {
  readonly v: typeof PLANS_FILE_VERSION;
  readonly site: string;
  readonly catalogHash: string;
  /** Plan hash to plan, in the order of build.json. */
  readonly plans: Readonly<Record<string, ScreenPlan>>;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The bodies of every plan in the set. A plan without a job cannot happen (every plan came from a build); it is simply absent. */
export function plansFileOf(set: BuildSet, jobs: readonly AuditJob[]): PlansFile {
  const bodies = new Map(jobs.map((j) => [j.planHash as string, j.plan] as const));
  const plans: Record<string, ScreenPlan> = {};
  for (const p of set.plans) {
    const body = bodies.get(p.planHash);
    if (body !== undefined) plans[p.planHash] = body;
  }
  return { v: PLANS_FILE_VERSION, site: set.site, catalogHash: set.catalogHash, plans };
}

/** Writes `attest/plans.json` beside build.json; returns its name for the message. */
export function writePlans(siteDir: string, set: BuildSet, jobs: readonly AuditJob[]): string {
  const file = plansFileOf(set, jobs);
  writeJson(join(siteDir, ATTEST_DIR, PLANS_FILE), file);
  return PLANS_MSG.wrote(Object.keys(file.plans).length, `${ATTEST_DIR}/${PLANS_FILE}`);
}

/** The file as read, or undefined when there is none; a file that is not ours throws nothing here, `checkPlans` names why. */
export function readPlans(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** What is wrong with a plans file against the set it belongs to; empty when it stands up. */
export async function checkPlans(file: unknown, set: BuildSet): Promise<string[]> {
  if (!isRecord(file) || file['v'] !== PLANS_FILE_VERSION || !isRecord(file['plans'])) return [PLANS_MSG.notOurs];
  if (file['catalogHash'] !== set.catalogHash) return [PLANS_MSG.otherCatalog];
  const bodies = file['plans'];
  const problems: string[] = [];
  for (const [hash, body] of Object.entries(bodies)) {
    const real = isRecord(body) ? await planHash(body as unknown as ScreenPlan) : undefined;
    if (real !== hash) problems.push(PLANS_MSG.mismatch(hash.slice(0, 12)));
  }
  const known = new Set(set.plans.map((p) => p.planHash as string));
  for (const p of set.plans) if (!(p.planHash in bodies)) problems.push(PLANS_MSG.missing(p.planHash.slice(0, 12), p.step));
  for (const hash of Object.keys(bodies)) if (!known.has(hash)) problems.push(PLANS_MSG.extra(hash.slice(0, 12)));
  return problems;
}
