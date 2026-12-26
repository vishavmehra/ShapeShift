// attest/floor.json: what axe-core found on the site's own pages, before SHAPESHIFT touches them (the
// "floor", accessibility.md section 9). Rule ids, impact and element counts only: never the page's text or
// markup. Written by `shapeshift floor`, read by `shapeshift report`. A file this CLI did not write is
// refused with its name, never half-used.
import { readFileSync } from 'node:fs';
import { CliError } from './errors';
import { FLOOR_MSG } from './messages-owner';

export interface FloorViolation {
  readonly rule: string;
  readonly impact: string;
  /** Elements of the page that break the rule (the most any one viewport found). */
  readonly nodes: number;
}

export interface FloorPage {
  readonly page: string;
  readonly violations: readonly FloorViolation[];
  /** Rules axe could not decide (needs a person). */
  readonly incomplete: readonly string[];
}

export interface FloorFile {
  readonly v: 1;
  readonly site: string;
  readonly engine: string;
  readonly viewports: readonly string[];
  readonly pages: readonly FloorPage[];
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

function pageOf(x: unknown): FloorPage | undefined {
  if (!isRecord(x) || typeof x['page'] !== 'string' || !strings(x['incomplete']) || !Array.isArray(x['violations'])) return undefined;
  const violations: FloorViolation[] = [];
  for (const v of x['violations'] as unknown[]) {
    if (!isRecord(v) || typeof v['rule'] !== 'string' || typeof v['impact'] !== 'string' || typeof v['nodes'] !== 'number' || !Number.isInteger(v['nodes'])) return undefined;
    violations.push({ rule: v['rule'], impact: v['impact'], nodes: v['nodes'] });
  }
  return { page: x['page'], violations, incomplete: x['incomplete'] };
}

/** The floor file, or undefined when there is none; a file that is not ours is an error. */
export function readFloor(path: string): FloorFile | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CliError(FLOOR_MSG.badFile);
  }
  if (!isRecord(raw) || raw['v'] !== 1 || typeof raw['site'] !== 'string' || typeof raw['engine'] !== 'string' || !strings(raw['viewports']) || !Array.isArray(raw['pages'])) {
    throw new CliError(FLOOR_MSG.badFile);
  }
  const pages = raw['pages'].map(pageOf);
  if (pages.some((p) => p === undefined)) throw new CliError(FLOOR_MSG.badFile);
  return { v: 1, site: raw['site'], engine: raw['engine'], viewports: raw['viewports'], pages: pages as FloorPage[] };
}
