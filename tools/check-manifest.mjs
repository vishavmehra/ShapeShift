#!/usr/bin/env node
// check:manifest (constraints.md promised it): each site's agent-manifest.json agrees with the site's own actions and network.
//   node tools/check-manifest.mjs
// It checks what `npm run conformance` (build_network --check, the Stage 1 rehearsal) does not: that every tool the manifest hands the
// assistant is an action the site defines, that a tool which changes something has a review step, that the manifest never claims a mock
// router, that peers are plain https origins under a closed policy, and that the network file it names exists and names its front man.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FACT_SITES, siteFacts } from './lib/site-facts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** @returns {string[]} one line per problem; empty when the manifest and the site agree */
export function problemsFor(id, manifest, facts, networkText) {
  const found = [];
  for (const tool of manifest.actions.agentTools) {
    const action = facts.actions.find((a) => a.name === tool);
    if (!action) found.push(`${id}: agentTools names "${tool}", which no action of the site defines`);
    else if (action.effect !== 'read' && !action.review) found.push(`${id}: tool "${tool}" is ${action.effect} and has no review step (reviewDetails)`);
  }
  if (manifest.llm_router?.mock !== false) found.push(`${id}: llm_router.mock is not false`);
  if (manifest.peer_policy?.mode !== 'closed') found.push(`${id}: peer_policy.mode is not "closed"`);
  for (const origin of manifest.allowed_peers) {
    if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) found.push(`${id}: allowed peer "${origin}" is not a plain https origin`);
  }
  const [network] = manifest.networks;
  if (networkText === null) found.push(`${id}: the network file ${network.hocon} does not exist`);
  else if (!networkText.includes(network.front_man)) found.push(`${id}: the network file does not name its front man "${network.front_man}"`);
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = [];
  for (const facts of await siteFacts(root, FACT_SITES)) {
    const dir = join(root, 'sites', facts.id);
    const manifest = JSON.parse(readFileSync(join(dir, 'agent-manifest.json'), 'utf8'));
    const file = join(dir, manifest.networks[0].hocon);
    problems.push(...problemsFor(facts.id, manifest, facts, existsSync(file) ? readFileSync(file, 'utf8') : null));
  }
  for (const p of problems) console.error(`FAIL ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(`ok manifests of ${FACT_SITES.join(', ')} agree with their actions and networks`);
}
