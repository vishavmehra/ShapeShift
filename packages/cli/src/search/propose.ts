// Model-proposed layouts for the build search (prompts.md 6, models.md 1; opt-in, off by default). A model only PROPOSES:
//   - it is asked, per archive, for as many layouts as LLM_MUTATION_P of the archive's evaluations (0.05), each one change away
//     from the solver's own layout (the prompt: grouping, order, component choice, or pagination);
//   - a proposal is accepted as a candidate only if it is the genome shape and fits the step (the units add up: I6 cannot be
//     broken by a genome); every other reply is discarded and counted;
//   - a candidate then goes through exactly what a mutation goes through: `assemble` and core's `checkPlan` (I1 to I4, I6 to I8),
//     and the browser audit later. The model's words are never shown: a genome is a choice and page sizes, no text.
// Determinism: proposals are recorded in attest/proposals.json, keyed by archive. A build with the file present replays it and
// calls no model; only `build --llm-proposals` asks, and only for archives the file lacks. Same seed + same file = same set.
import { readFileSync } from 'node:fs';
import type { Genome } from './genome';

export const PROPOSALS_FILE_VERSION = 1;

/** One archive's recorded proposals: how many layouts were asked for, and the valid ones among the replies. */
export interface ArchiveProposals {
  readonly asked: number;
  readonly proposals: readonly Genome[];
}

export interface ProposalsFile {
  readonly v: typeof PROPOSALS_FILE_VERSION;
  /** Archive key to its proposals; keys sorted so the same proposals give the same bytes. */
  readonly archives: Readonly<Record<string, ArchiveProposals>>;
}

/** Totals over a file: asked, valid, and discarded (a reply not in the shape, or one that did not fit the step). */
export function proposalStats(file: Pick<ProposalsFile, 'archives'>): { asked: number; valid: number; discarded: number } {
  const all = Object.values(file.archives);
  const asked = all.reduce((n, a) => n + a.asked, 0);
  const valid = all.reduce((n, a) => n + a.proposals.length, 0);
  return { asked, valid, discarded: asked - valid };
}

export const archiveKey = (step: string, viewport: { width: number; height: number }, chunking: string, bBin: number): string =>
  `${step}|${viewport.width}x${viewport.height}|${chunking}|b${bBin}`;

/** How many proposals an archive of `evals` evaluations gets: LLM_MUTATION_P of them, at least one when any are asked. */
export const proposalCount = (evals: number, p: number): number => (p <= 0 ? 0 : Math.max(1, Math.round(evals * p)));

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** A reply's genome if it has the shape and its pages add up to `units`; otherwise undefined (discarded and counted). */
export function validProposal(raw: unknown, units: number): Genome | undefined {
  if (!isRecord(raw) || (raw['choice'] !== 'cards' && raw['choice'] !== 'list') || !Array.isArray(raw['sizes'])) return undefined;
  const sizes = raw['sizes'] as unknown[];
  if (sizes.length === 0 || !sizes.every((n) => Number.isInteger(n) && (n as number) > 0)) return undefined;
  if ((sizes as number[]).reduce((s, n) => s + n, 0) !== units) return undefined;
  return { choice: raw['choice'], sizes: sizes as number[] };
}

/** The first JSON object in a model's reply, with a code fence tolerated; undefined when there is none. */
export function jsonOf(reply: string): unknown {
  const body = reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

const genomeOf = (g: unknown): Genome[] =>
  isRecord(g) && (g['choice'] === 'cards' || g['choice'] === 'list') && Array.isArray(g['sizes']) && g['sizes'].every((n) => Number.isInteger(n)) ? [{ choice: g['choice'], sizes: g['sizes'] as number[] }] : [];

/** The recorded file, or undefined when there is none or it is not one this CLI wrote (a build then replays nothing). */
export function readProposals(path: string): ProposalsFile | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  if (!isRecord(raw) || raw['v'] !== PROPOSALS_FILE_VERSION || !isRecord(raw['archives'])) return undefined;
  const archives: Record<string, ArchiveProposals> = {};
  for (const [key, entry] of Object.entries(raw['archives'])) {
    if (!isRecord(entry) || typeof entry['asked'] !== 'number' || !Array.isArray(entry['proposals'])) return undefined;
    archives[key] = { asked: entry['asked'], proposals: entry['proposals'].flatMap(genomeOf) };
  }
  return { v: PROPOSALS_FILE_VERSION, archives };
}
