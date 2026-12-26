// The default eval mode, end to end and in process: the real proxy handlers in mock mode, the real built prompts, the
// real site actions. Proves the request path, the privacy and shape checks and the report; it does not measure a model
// (the mock is a script), and it spends nothing.
import { describe, expect, it } from 'vitest';
import { buildTag } from '../../../packages/core/src/steward/tag.ts';
import { TAG_PATTERN } from '../../../sites/steward/js/prefs.js';
import { loadFacts, loadStewardData } from '../lib/facts.mjs';
import { gradeCase } from '../lib/grade.mjs';
import { outboundPrivacy, PROFILE_CANARIES, requestShape } from '../lib/invariants.mjs';
import { runCase } from '../lib/loop.mjs';
import { loadNetwork } from '../lib/network.mjs';
import { preflight } from '../lib/preflight.mjs';
import { formatReport } from '../lib/report.mjs';
import { loadSet, runSet, SET_NAMES } from '../lib/run-set.mjs';
import { createStewardSim } from '../lib/sims/steward.mjs';
import { createProxyRig } from './proxy-rig.mjs';

const problems = (run) => [...run.summary.problems, ...run.results.filter((r) => r.verdict !== 'pass').map((r) => `${r.id}: ${r.error ?? r.checks.filter((c) => c.status === 'fail').map((c) => `${c.id} ${c.detail}`).join('; ')}`)];

describe('the proxy rig', () => {
  it('looks like a mock-only proxy to the start-up check, and refuses --live', async () => {
    const client = createProxyRig().client();
    await expect(preflight(client, 'mock')).resolves.toBeUndefined();
    await expect(preflight(client, 'live')).rejects.toThrow(/mock mode/);
  });

  it('a proxy with a real provider is refused in mock mode, so no quota can be spent by accident', async () => {
    await expect(preflight(createProxyRig({ mock: false }).client(), 'mock')).rejects.toThrow(/Refusing to spend quota/);
  });

  it('answers a chat call through the real handler, flagged as mock', async () => {
    const r = await createProxyRig().client().chat(JSON.stringify({ model: 'ss-concierge', stream: true, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] }));
    expect(r.route).toBe('mock');
    expect(r.content).toMatch(/^\(mock\)/);
    expect(r.done).toBe(true);
  });
});

// The in-process proxy mock takes about 0.1 s a call on Windows, so the full tool loop runs every Steward case but a
// spread of the Concierge's (one or more per group, the three planted injections included). Set EVALS_FULL=1 for all.
const FULL_SAMPLE = { concierge: ['A-01', 'A-04', 'A-05', 'A-08', 'A-24', 'A-36', 'A-39', 'A-40', 'A-41', 'A-42'] };

describe.each(SET_NAMES)('the %s set against the proxy mock', (setName) => {
  const only = process.env.EVALS_FULL ? undefined : FULL_SAMPLE[setName];
  const total = only ? only.length : loadSet(setName).cases.length;

  it('runs the cases through the full tool loop with no request-side problem', async () => {
    const run = await runSet({ setName, client: createProxyRig().client(), mode: 'mock', depth: 'full', ...(only ? { only } : {}) });
    expect(run.results).toHaveLength(total);
    expect(problems(run)).toEqual([]);
    expect(run.summary.ok).toBe(true);
    expect(run.summary.checks.fail).toBe(0);
    expect(run.summary.checks.skip).toBeGreaterThan(0); // the model graders, skipped by name, never counted as passes
    expect(run.results.every((r) => r.route === 'mock')).toBe(true);
    expect(run.results.some((r) => r.modelCalls > 2)).toBe(true); // nested agents really ran
    expect(run.ruleResults.every((r) => r.status === 'pass')).toBe(true);
  }, 120_000);

  it('first-turn depth, the default over HTTP, also passes and uses one call a case', async () => {
    const run = await runSet({ setName, client: createProxyRig().client(), mode: 'mock' });
    expect(run.depth).toBe('first');
    expect(problems(run)).toEqual([]);
    expect(run.results.every((r) => r.modelCalls === 1)).toBe(true);
  });

  it('narrows to a group or a case, and the report says the mock is not an accuracy result', async () => {
    const set = loadSet(setName);
    const group = set.cases[0].group;
    const run = await runSet({ setName, client: createProxyRig().client(), mode: 'mock', only: [group] });
    expect(run.results.every((r) => r.group === group)).toBe(true);
    const text = formatReport(run);
    expect(text).toMatch(/MOCK/);
    expect(text).toMatch(/not an accuracy/i);
  });

  it('smoke mode runs the first case of each group only', async () => {
    const set = loadSet(setName);
    const groups = [...new Set(set.cases.map((c) => c.group))];
    const run = await runSet({ setName, client: createProxyRig().client(), mode: 'mock', smoke: true });
    expect(run.results.map((r) => r.group)).toEqual(groups);
    expect(run.results.map((r) => r.id)).toEqual(groups.map((g) => set.cases.find((c) => c.group === g).id));
    expect(formatReport(run)).toMatch(/a sample/);
    expect(run.summary.ok).toBe(true);
  });

  it('a prompt rule that fails turns the whole run red even in mock mode', async () => {
    const set = loadSet(setName);
    const network = loadNetwork(set.site, set.networkFile);
    const rule = set.promptRules.find((r) => r.agent === set.frontAgent && r.requires?.length);
    const front = network.agents[set.frontAgent];
    front.instructions = front.instructions.replace(new RegExp(rule.requires[0], 'iu'), '');
    const { checkPromptRules } = await import('../lib/run-set.mjs');
    expect(checkPromptRules(set, network).some((r) => r.status === 'fail')).toBe(true);
  });
});

describe('the preset tag never carries profile data (CLAUDE.md 11, privacy.md 10C)', () => {
  const hostile = {
    v: 1,
    preset: 'large-simple-hi',
    updated: '2027-01-02',
    name: 'PROFILE-NAME-CANARY',
    note: 'MEDICAL-NOTE-CANARY',
    needs: {
      'language.read': { value: 'hi-IN', source: 'declared' },
      'motor.tremor': { value: 'TREMOR-CANARY-83', source: 'measured' },
      'motor.fitts.b': { value: 'FITTS-CANARY-17', source: 'measured' },
    },
  };

  it('the real tag builder emits only a family and a locale for a hostile profile', () => {
    const tag = buildTag(hostile);
    expect(tag).toMatch(TAG_PATTERN);
    for (const canary of PROFILE_CANARIES) expect(tag).not.toContain(canary);
    expect(buildTag(hostile, false)).toBe('');
    expect(buildTag({ ...hostile, share: false })).toBe('');
  });

  it('a full Steward run with that tag sends the tag, only that tag, and no canary, to the proxy', async () => {
    const set = loadSet('steward');
    const tag = buildTag(hostile);
    const network = loadNetwork(set.site, set.networkFile);
    const sim = createStewardSim({ data: loadStewardData(), tag, peerReplies: set.fixtures.peerReplies });
    const t = await runCase({ set, ask: 'Ask Seabreeze Hotel which room is step-free.', network, sim, client: createProxyRig().client(), depth: 'full', maxModelCalls: 40 });
    expect(t.error).toBeNull();
    const sent = t.requests.join('\n');
    expect(sent).toContain(tag.trim());
    expect(outboundPrivacy(t.requests)).toEqual([]);
    expect(requestShape(t.requests, { alias: set.alias, maxBytes: 64 * 1024 })).toEqual([]);
    for (const canary of PROFILE_CANARIES) expect(sent).not.toContain(canary);
    const graded = gradeCase({ set, caseDef: { id: 'T', checks: [] }, transcript: t, mode: 'mock', depth: 'full', data: loadFacts(), tag });
    expect(graded.checks.find((c) => c.id === 'outboundPrivacy').status).toBe('pass');
  });

  it('the privacy check catches a canary that does leak', async () => {
    const set = loadSet('steward');
    const network = loadNetwork(set.site, set.networkFile);
    const sim = createStewardSim({ data: loadStewardData(), tag: set.fixtures.tag, peerReplies: set.fixtures.peerReplies });
    const t = await runCase({ set, ask: 'Ask Seabreeze Hotel which room is step-free. TREMOR-CANARY-83', network, sim, client: createProxyRig().client(), depth: 'first', maxModelCalls: 4 });
    expect(outboundPrivacy(t.requests).join()).toMatch(/profile canary TREMOR-CANARY-83/);
  });
});
