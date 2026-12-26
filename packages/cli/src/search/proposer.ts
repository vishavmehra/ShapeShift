// The model call behind `build --llm-proposals` (prompts.md 6): one request per proposed layout, sent to the same ss-writer client as
// `copy`. The model sees the step's fields as row and option counts, the current layout as `{choice, sizes}` and the chunking
// family; never a field name's value, a profile, an ability bin or a person (R6). Its reply is parsed, not trusted: see propose.ts.
import type { FieldMetric } from '../../../core/src/layout/chunk';
import type { WriterClient } from '../copy-writer';
import type { Genome } from './genome';
import { archiveKey, jsonOf, proposalCount, validProposal } from './propose';
import type { ArchiveProposals } from './propose';
import { SEARCH } from './config';

/** The components a layout may use: the genome's `choice` names one of these. Filled into the prompt's `{{catalog}}`. */
export const CHOICE_COMPONENTS = 'ss-choice-cards, ss-choice-list';

export interface ProposalInput {
  readonly fields: readonly FieldMetric[];
  readonly layout: Genome;
  readonly family: string;
}

/** Ask for `count` layouts; the replies as parsed JSON (undefined for a reply that was not JSON). A failed call propagates. */
export type AskFn = (input: ProposalInput, count: number) => Promise<readonly unknown[]>;

export function makeAsk(client: WriterClient, promptText: string): AskFn {
  const system = promptText.replace('{{catalog}}', CHOICE_COMPONENTS);
  return async (input, count) => {
    const replies: unknown[] = [];
    for (let i = 0; i < count; i += 1) {
      const user = JSON.stringify({ fields: input.fields, layout: input.layout, class: input.family, proposal: `${i + 1} of ${count}` });
      replies.push(jsonOf(await client.complete({ system, user })));
    }
    return replies;
  };
}

/** Where a build gets model proposals from: the recorded file first, and a model only for archives it lacks, and only when asked to. */
export interface ProposalSource {
  /** Recorded proposals by archive key: replayed, never asked again. */
  readonly replay: ReadonlyMap<string, ArchiveProposals>;
  /** Present only with `--llm-proposals`: archives the file lacks are asked for. */
  readonly ask?: AskFn;
  /** Every archive's proposals this build used, replayed or new: what `attest/proposals.json` is written from. */
  readonly used: Map<string, ArchiveProposals>;
}

/** The valid proposals for one archive: replayed, or asked for (and counted) when the source may ask; otherwise none. */
export async function proposalsFor(
  source: ProposalSource | undefined,
  at: { step: string; viewport: { width: number; height: number }; chunking: string; bBin: number },
  parent: Genome,
  fields: readonly FieldMetric[],
  evals: number,
): Promise<readonly Genome[]> {
  if (source === undefined) return [];
  const key = archiveKey(at.step, at.viewport, at.chunking, at.bBin);
  const known = source.replay.get(key);
  if (known !== undefined) {
    source.used.set(key, known);
    return known.proposals;
  }
  if (source.ask === undefined) return [];
  const count = proposalCount(evals, SEARCH.llmMutationP);
  const units = parent.sizes.reduce((s, n) => s + n, 0);
  const valid = (await source.ask({ fields, layout: parent, family: at.chunking }, count)).flatMap((r) => {
    const g = validProposal(r, units);
    return g === undefined ? [] : [g];
  });
  source.used.set(key, { asked: count, proposals: valid });
  return valid;
}
