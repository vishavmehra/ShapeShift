// attest/regression.json: the regression agents' sweep report written by `shapeshift regress` and read by
// `shapeshift report` (agents/report.ts has the shape). Plain numbers by agent and sweep point, and the key
// `not-human-outcomes`. A file this CLI did not write is refused with its name, never half-used.
import { readFileSync } from 'node:fs';
import type { RegressionReport } from './agents/report';
import { CliError } from './errors';
import { AGENTS } from './search/config';
import { REGRESS_MSG } from './messages-owner';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const three = (x: unknown): boolean => isRecord(x) && ['shaped', 'solver', 'aa'].every((k) => num(x[k]));

/** NEW-8: a file that carries the typical page while its size is unsourced is from before the guard; it is never shown. */
const carriesTypical = (x: unknown): boolean => JSON.stringify(x).includes('"typical"');

export function isRegressionReport(x: unknown): x is RegressionReport {
  if (!AGENTS.baselines.typicalSourced && carriesTypical(x)) return false;
  if (!isRecord(x) || x['v'] !== 1 || x['note'] !== 'not-human-outcomes' || !num(x['seed']) || !num(x['evalsPerStep']) || !num(x['trials']) || !num(x['niches']) || !Array.isArray(x['agents'])) return false;
  return x['agents'].every(
    (a: unknown) =>
      isRecord(a) &&
      ['pointer', 'head', 'memory', 'reader'].includes(a['agent'] as string) &&
      (a['unit'] === 'ms' || a['unit'] === 'steps') &&
      Array.isArray(a['points']) &&
      a['points'].every((pt: unknown) => isRecord(pt) && (pt['param'] === null || num(pt['param'])) && three(pt['completion']) && three(pt['effort']) && isRecord(pt['ratio']) && ['aa', 'solver'].every((k) => num((pt['ratio'] as Record<string, unknown>)[k]))),
  );
}

/** The report file, or undefined when there is none; a file that is not ours is an error. */
export function readRegression(path: string): RegressionReport | undefined {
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
    throw new CliError(REGRESS_MSG.badFile);
  }
  if (!isRegressionReport(raw)) throw new CliError(REGRESS_MSG.badFile);
  return raw;
}
