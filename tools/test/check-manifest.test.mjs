// tools/check-manifest.mjs: the real manifests pass, and each rule fails on a manifest that breaks it.
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { problemsFor } from '../check-manifest.mjs';

const script = fileURLToPath(new URL('../check-manifest.mjs', import.meta.url));
const manifest = () => ({
  actions: { agentTools: ['look', 'pay'] },
  llm_router: { mock: false },
  peer_policy: { mode: 'closed' },
  allowed_peers: ['https://peer.example'],
  networks: [{ hocon: './n.network.json', front_man: 'front' }],
});
const facts = () => ({ actions: [{ name: 'look', effect: 'read', review: false }, { name: 'pay', effect: 'irreversible', review: true }] });

describe('check-manifest', () => {
  it('passes on the sites of this repository', () => {
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });
  it('accepts a manifest that agrees with its actions', () => {
    expect(problemsFor('s', manifest(), facts(), '{"x":"front"}')).toEqual([]);
  });
  it('fails a tool no action defines', () => {
    const m = manifest(); m.actions.agentTools.push('ghost');
    expect(problemsFor('s', m, facts(), 'front').join()).toMatch(/"ghost", which no action/);
  });
  it('fails a tool that changes something and has no review step', () => {
    const f = facts(); f.actions[1].review = false;
    expect(problemsFor('s', manifest(), f, 'front').join()).toMatch(/"pay" is irreversible and has no review/);
  });
  it('fails a mock router, an open peer policy and a peer that is not a plain https origin', () => {
    const m = manifest(); m.llm_router.mock = true; m.peer_policy.mode = 'open'; m.allowed_peers = ['http://x.example/path'];
    const text = problemsFor('s', m, facts(), 'front').join('\n');
    expect(text).toMatch(/mock is not false/); expect(text).toMatch(/not "closed"/); expect(text).toMatch(/not a plain https origin/);
  });
  it('fails a missing network file and a network that does not name its front man', () => {
    expect(problemsFor('s', manifest(), facts(), null).join()).toMatch(/does not exist/);
    expect(problemsFor('s', manifest(), facts(), '{"x":"other"}').join()).toMatch(/does not name its front man/);
  });
});
