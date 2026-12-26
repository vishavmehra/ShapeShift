// T-644 and T-645 (docs/prompts.md 1.1, 1.2). The site prompts live in the HOCON files (the source of truth; HOCON has no includes), and
// prompt-lint (prompts.test.mjs) already proves every agent there has a complete header. This covers what that does not: the build-time
// prompt files the docs name, that no second copy of a site prompt exists to drift, and the one label per turn a trace span would carry.
// Where the label goes into the `ss.turn` span is a ports change: scratchpad/integration/b3b/register.txt.
// T-648 adds: the document text of a prompt is the HOCON's (compareDocs), every agent has a prompt rule in its eval set, and no prompt carries more than the preset tag (R6).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { outboundPrivacy } from '../lib/invariants.mjs';
import { loadNetwork } from '../lib/network.mjs';
import { blocksAsMarkdown, compareDocs, promptBlocks } from '../lib/prompt-docs.mjs';
import { PROMPT_SITES, readHeaders } from '../lib/prompt-lint.mjs';
import { loadSet, SET_NAMES } from '../lib/run-set.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8');
const HEADER = /^# prompt: ([a-z][a-z0-9-]*) v(\d+) \((\d{4}-\d{2}-\d{2})\)\s*$/;
/** What a span may carry for a prompt: a lower-case name and a version, nothing a sentence could hide in. */
const LABEL = /^[a-z][a-z0-9-]* v\d+$/;

const frontLabel = ({ site, hocon, network }) => {
  const manifest = JSON.parse(read(`sites/${site}/agent-manifest.json`));
  const front = manifest.networks.find((n) => `${n.name}.network.json` === network)?.front_man;
  const prompt = readHeaders(read(`sites/${site}/${hocon}`)).get(front)?.prompt;
  return prompt ? `${prompt.name} v${prompt.version}` : undefined;
};

describe('T-644: the prompt files are where prompts.md says', () => {
  it('the three build-time prompts are in packages/cli/prompts, each starting with a header that names it', () => {
    expect(readdirSync(new URL('packages/cli/prompts/', repo)).sort()).toEqual(['mutate.txt', 'writer-hi.txt', 'writer-plain.txt']);
    for (const name of ['writer-plain', 'writer-hi', 'mutate']) {
      const first = read(`packages/cli/prompts/${name}.txt`).split(/\r?\n/)[0];
      expect(HEADER.exec(first)?.[1], `${name}.txt starts with "# prompt: ${name} vN (date)"`).toBe(name);
    }
  });

  it('a site prompt exists once, in its HOCON: no sites/<site>/prompts folder holds a copy that could drift', () => {
    for (const { site } of PROMPT_SITES) expect(existsSync(new URL(`sites/${site}/prompts/`, repo)), site).toBe(false);
  });
});

describe('T-645: every prompt has a version, and a turn can name the one it ran', () => {
  it('each site\'s front agent has a "name vN" label, plain enough for a closed span value', () => {
    for (const s of PROMPT_SITES) expect(frontLabel(s), `${s.site} front agent`).toMatch(LABEL);
  });

  it('every agent\'s label in every site is different, so a trace maps to one prompt', () => {
    const labels = PROMPT_SITES.flatMap((s) =>
      [...readHeaders(read(`sites/${s.site}/${s.hocon}`)).values()].map((h) => `${h.prompt.name} v${h.prompt.version}`));
    expect(labels.length).toBeGreaterThanOrEqual(PROMPT_SITES.length * 2);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) expect(label).toMatch(LABEL);
  });

  it('the label check rejects what must never reach a span', () => {
    for (const bad of ['', 'Concierge v3', 'concierge 3', 'concierge v3 (2026-12-22)', 'concierge v3; drop', 'a sentence about the guest v1']) {
      expect(LABEL.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('T-648: the prompt in docs/prompts.md is the prompt in the HOCON, and the eval sets cover it', () => {
  const blocks = promptBlocks();
  const document = blocksAsMarkdown(blocks);
  const agentCount = PROMPT_SITES.reduce((n, s) => n + readHeaders(read(`sites/${s.site}/${s.hocon}`)).size, 0);

  it('gives one block per agent and one per shared string, and a document made of them matches, with any line ending', () => {
    expect(blocks.filter((b) => b.key.startsWith('# prompt: '))).toHaveLength(agentCount);
    expect(blocks.some((b) => b.key.startsWith('# shared: visitor_rules'))).toBe(true);
    expect(compareDocs(document, blocks)).toEqual([]);
    expect(compareDocs(document.replace(/\n/g, '\r\n'), blocks)).toEqual([]);
  });

  it.each([
    ['a version the HOCON has moved past', (d) => d.replace('# prompt: steward v4', '# prompt: steward v2'), /# prompt: steward: differs .* line 1/],
    ['one changed word in a rule', (d) => d.replace('You never see the guest', 'You may see the guest'), /# prompt: concierge: differs .* line \d+/],
    ['a missing block', (d) => d.slice(0, d.lastIndexOf('```text')), /no ```text block/],
    ['text that is not in a fence', (d) => d.replace(/```text\n/g, '').replace(/\n```/g, ''), /no ```text block/],
  ])('the check reports %s', (_label, change, problem) => {
    expect(compareDocs(change(document), blocks).join('\n')).toMatch(problem);
  });

  it('every agent in every site has a prompt rule in its eval set, and every rule names an agent that has a header', () => {
    for (const name of SET_NAMES) {
      const set = loadSet(name);
      const site = PROMPT_SITES.find((s) => s.site === set.site);
      const agents = [...readHeaders(read(`sites/${site.site}/${site.hocon}`)).keys()];
      for (const agent of agents) expect(set.promptRules.some((r) => r.agent === agent), `${name}: no prompt rule for ${agent}`).toBe(true);
      for (const rule of set.promptRules) expect(agents, `${name}.${rule.id}`).toContain(rule.agent);
    }
  });

  const request = (content) => JSON.stringify({ messages: [{ role: 'system', content }], tools: [] });
  it('R6: no prompt, as the model reads it, holds a profile word, an email, a phone number or a tag off the closed grammar', () => {
    for (const set of SET_NAMES.map(loadSet)) {
      for (const [agent, spec] of Object.entries(loadNetwork(set.site, set.networkFile).agents)) {
        expect(outboundPrivacy([request(spec.instructions)]), `${set.site}/${agent}`).toEqual([]);
      }
    }
  });

  it('the privacy check does catch what it is there for', () => {
    for (const bad of ['The visitor has a tremor.', 'Write to guest@example.com.', 'Call 9876543210.', 'Begin with [preset: hands-free-head, en-IN].', 'Begin with [preset: lean, en-IN extra].']) {
      expect(outboundPrivacy([request(bad)]).length, bad).toBeGreaterThan(0);
    }
    expect(outboundPrivacy([request('A tag such as [preset: large-simple, hi-IN] is for display. Never type [preset: ...].')])).toEqual([]);
  });
});
