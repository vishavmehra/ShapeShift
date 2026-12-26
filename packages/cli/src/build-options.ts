// The flags that steer `build`'s layout search: `--seed`, `--evals` and `--no-search`. The seed and the
// rejected plans of the build already in the folder carry over (a rebuild must not bring a rejected plan
// back); a changed seed starts the search over, and the old rejections then match nothing.
import type { BuildOptions, BuildSet } from './build';
import { CliError } from './errors';
import { SEARCH_MSG } from './messages-owner';
import { SEARCH } from './search/config';

export interface SearchFlags {
  readonly seed?: string | undefined;
  readonly evals?: string | undefined;
  readonly noSearch?: boolean | undefined;
  /** `--llm-proposals`: ask a model for layouts too (opt-in, search/propose.ts). */
  readonly llmProposals?: boolean | undefined;
}

const SEED_MAX = 0xffffffff;

export function buildOptions(flags: SearchFlags, previous?: BuildSet): BuildOptions {
  if (flags.noSearch === true) return {};
  const seed = flags.seed === undefined ? (previous?.search?.seed ?? SEARCH.defaultSeed) : Number(flags.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > SEED_MAX || (flags.seed !== undefined && !/^\d+$/.test(flags.seed))) throw new CliError(SEARCH_MSG.badSeed(flags.seed ?? ''));
  const evals = flags.evals === undefined ? SEARCH.evalsPerStep : Number(flags.evals);
  const [low, high] = SEARCH.evalsRange;
  if (!Number.isInteger(evals) || evals < low || evals > high) throw new CliError(SEARCH_MSG.badEvals(flags.evals ?? '', low, high));
  return { search: { seed, evalsPerStep: evals, rejected: previous?.search?.rejected ?? [] } };
}
