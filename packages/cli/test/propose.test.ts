// Model-proposed layouts (prompts.md 6): opt-in, validated, counted, recorded, replayed. A model only proposes.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli';
import { askFor, proposalSource } from '../src/build-commands';
import type { WriterClient } from '../src/copy-writer';
import { jsonOf, proposalCount, proposalStats, readProposals, validProposal } from '../src/search/propose';
import { makeAsk } from '../src/search/proposer';
import { SEARCH } from '../src/search/config';
import { captureIo, cleanTempSites, tempSite } from './helpers';

vi.setConfig({ testTimeout: 600_000 });
afterAll(cleanTempSites);

describe('validProposal: only the genome shape that fits the step is kept', () => {
  it('accepts a choice and page sizes that add up to the units', () => {
    expect(validProposal({ choice: 'cards', sizes: [2, 3] }, 5)).toEqual({ choice: 'cards', sizes: [2, 3] });
    expect(validProposal({ choice: 'list', sizes: [5] }, 5)).toEqual({ choice: 'list', sizes: [5] });
  });

  it.each([
    ['sizes that do not add up', { choice: 'cards', sizes: [2, 2] }],
    ['a field dropped (I6)', { choice: 'cards', sizes: [4] }],
    ['an empty page', { choice: 'cards', sizes: [0, 5] }],
    ['a fraction', { choice: 'cards', sizes: [2.5, 2.5] }],
    ['another component', { choice: 'ss-dropdown', sizes: [5] }],
    ['no sizes', { choice: 'cards' }],
    ['a string', 'cards'],
    ['null', null],
    ['an array', [1, 2]],
  ])('discards %s', (_why, raw) => {
    expect(validProposal(raw, 5)).toBeUndefined();
  });
});

describe('the numbers and the reply parser', () => {
  it('asks for LLM_MUTATION_P of the evaluations, at least one, none at p 0', () => {
    expect(SEARCH.llmMutationP).toBe(0.05);
    expect(proposalCount(160, 0.05)).toBe(8);
    expect(proposalCount(4, 0.05)).toBe(1);
    expect(proposalCount(160, 0)).toBe(0);
  });

  it('reads a JSON reply with a code fence, and nothing else', () => {
    expect(jsonOf('```json\n{"choice":"list","sizes":[1]}\n```')).toEqual({ choice: 'list', sizes: [1] });
    expect(jsonOf('here is a layout')).toBeUndefined();
  });
});

describe('makeAsk', () => {
  it('sends the prompt with the catalog filled in, and only counts, the layout and the family; one request per proposal', async () => {
    const seen: { system: string; user: string }[] = [];
    const client: WriterClient = {
      async complete(req) {
        seen.push(req);
        return '{"choice":"list","sizes":[2]}';
      },
    };
    const ask = makeAsk(client, 'Use only: {{catalog}}.');
    const replies = await ask({ fields: [{ rows: 1, options: 0 }, { rows: 4, options: 4 }], layout: { choice: 'cards', sizes: [2] }, family: 'few' }, 3);
    expect(replies).toHaveLength(3);
    expect(seen[0]?.system).toBe('Use only: ss-choice-cards, ss-choice-list.');
    expect(JSON.parse(seen[0]?.user ?? '{}')).toMatchObject({ fields: [{ rows: 1, options: 0 }, { rows: 4, options: 4 }], layout: { choice: 'cards', sizes: [2] }, class: 'few' });
    expect(seen[0]?.user).not.toMatch(/bin|motor|profile|name|email/i);
  });
});

describe('off by default; with the flag, recorded; then replayed with no model call', () => {
  it('with no flag and no file there is no source and no model call is possible', () => {
    expect(askFor(undefined, {})).toBeUndefined();
    expect(askFor(false, {})).toBeUndefined();
    expect(proposalSource(tempSite())).toBeUndefined();
  });

  it('--llm-proposals asks, validates and records; a rebuild with the file replays it, byte for byte, and cannot call the model', async () => {
    const dir = tempSite();
    let calls = 0;
    const model: WriterClient = {
      async complete({ user }) {
        calls += 1;
        // every third reply is not a layout; the others change the choice component and keep the pages
        if (calls % 3 === 0) return 'I would put the dates first.';
        const asked = JSON.parse(user) as { layout: { choice: string; sizes: number[] } };
        return JSON.stringify({ choice: asked.layout.choice === 'cards' ? 'list' : 'cards', sizes: asked.layout.sizes });
      },
    };
    const first = captureIo();
    expect(await run(['build', dir, '--evals', '500', '--llm-proposals'], {}, first, process.cwd(), { writer: model })).toBe(0);
    expect(calls).toBeGreaterThan(0);
    const file = readProposals(join(dir, 'attest', 'proposals.json'));
    expect(file).toBeDefined();
    const stats = proposalStats(file ?? { archives: {} });
    expect(stats.asked).toBe(calls);
    expect(stats.valid).toBeGreaterThan(0);
    expect(stats.discarded).toBeGreaterThan(0);
    expect(stats.valid + stats.discarded).toBe(stats.asked);
    expect(first.outText()).toContain('model proposals:');
    const built = readFileSync(join(dir, 'attest', 'build.json'), 'utf8');
    const recorded = readFileSync(join(dir, 'attest', 'proposals.json'), 'utf8');

    // the same build again, with no flag and a model that must not be called
    const never: WriterClient = { complete: async () => { throw new Error('a replay must not call the model'); } };
    const second = captureIo();
    expect(await run(['build', dir, '--evals', '500'], {}, second, process.cwd(), { writer: never })).toBe(0);
    expect(second.outText()).toContain('replayed');
    expect(readFileSync(join(dir, 'attest', 'build.json'), 'utf8')).toBe(built);
    expect(readFileSync(join(dir, 'attest', 'proposals.json'), 'utf8')).toBe(recorded);
    expect(existsSync(join(dir, 'attest', 'plans.json'))).toBe(true);
  });
});
