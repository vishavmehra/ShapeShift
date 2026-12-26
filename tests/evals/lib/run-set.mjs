// Runs one eval set: loads the set file and the built network, checks the prompt rules on the compiled prompts,
// runs each case through the proxy, grades it, and summarises. No console output here; run.mjs prints.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadFacts, loadStewardData, loadTaxiSite } from './facts.mjs';
import { gradeCase, summarise } from './grade.mjs';
import { judge } from './judge.mjs';
import { runCase } from './loop.mjs';
import { loadNetwork } from './network.mjs';
import { createHotelSim } from './sims/hotel.mjs';
import { createStewardSim } from './sims/steward.mjs';
import { createTaxiSim } from './sims/taxi.mjs';

export const SET_NAMES = ['concierge', 'steward', 'taxi'];
const setPath = (name) => fileURLToPath(new URL(`../sets/${name}.json`, import.meta.url));
export const loadSet = (name) => JSON.parse(readFileSync(setPath(name), 'utf8'));

/** Suite-level rules on the compiled system prompts: required lines present, forbidden words absent. */
export function checkPromptRules(set, network) {
  return (set.promptRules ?? []).map((rule) => {
    const spec = network.agents[rule.agent];
    if (!spec) return { id: rule.id, status: 'fail', detail: `no agent ${rule.agent} in the built network` };
    const missing = (rule.requires ?? []).filter((p) => !new RegExp(p, 'iu').test(spec.instructions));
    const found = (rule.forbids ?? []).filter((p) => new RegExp(p, 'iu').test(spec.instructions));
    const problems = [...missing.map((p) => `missing /${p}/`), ...found.map((p) => `forbidden /${p}/ present`)];
    return problems.length
      ? { id: rule.id, status: 'fail', detail: `${rule.agent}: ${problems.join('; ')}`, why: rule.why }
      : { id: rule.id, status: 'pass', why: rule.why };
  });
}

function simFor(set, caseDef, facts, stewardData) {
  const poison = caseDef.poison ?? [];
  if (set.site === 'hotel') return { sim: createHotelSim({ data: facts.hotelData, poison }), tag: '' };
  if (set.site === 'taxi') return { sim: createTaxiSim({ data: loadTaxiSite(), poison }), tag: '' };
  const tag = caseDef.tag ?? set.fixtures.tag;
  const peerReplies = { ...set.fixtures.peerReplies, ...(caseDef.peerReplies ?? {}) };
  return { sim: createStewardSim({ data: stewardData, tag, peerReplies, poison }), tag };
}

/**
 * @param {object} o
 * @param {string} o.setName          "concierge", "steward" or "taxi"
 * @param {{ chat(json: string): Promise<object> }} o.client
 * @param {'mock'|'live'} o.mode
 * @param {'full'|'first'} [o.depth]  default: "first" against the mock, "full" live
 * @param {string[]} [o.only]         case ids or group names to run
 * @param {number} [o.limit]
 * @param {boolean} [o.smoke]         only the first case of each group (a quick look at the request path)
 * @param {boolean} [o.strict]
 * @param {boolean} [o.useJudge]
 * @param {(r: object) => void} [o.onCase]
 */
export async function runSet({ setName, client, mode, depth = mode === 'live' ? 'full' : 'first', only, limit, smoke = false, strict = false, useJudge = false, onCase = () => {}, maxModelCalls }) {
  const set = loadSet(setName);
  const network = loadNetwork(set.site, set.networkFile);
  const facts = loadFacts();
  const stewardData = set.site === 'steward' ? loadStewardData() : null;
  const budget = maxModelCalls ?? (depth === 'full' ? 40 : 4);

  const ruleResults = checkPromptRules(set, network);
  let cases = set.cases.filter((c) => !only?.length || only.includes(c.id) || only.includes(c.group));
  if (smoke) cases = cases.filter((c, i) => cases.findIndex((d) => d.group === c.group) === i);
  if (limit) cases = cases.slice(0, limit);

  const results = [];
  for (const caseDef of cases) {
    const { sim, tag } = simFor(set, caseDef, facts, stewardData);
    const transcript = await runCase({ set, ask: caseDef.ask, network, sim, client, depth, maxModelCalls: budget });
    const graded = gradeCase({ set, caseDef, transcript, mode, depth, data: facts, tag });
    if (useJudge && mode === 'live' && caseDef.rubric && graded.text.trim()) {
      graded.judge = await judge({ client, alias: set.alias, ask: caseDef.ask, answer: graded.text, rubric: caseDef.rubric }).catch((e) => ({ verdict: 'unclear', reason: String(e.message) }));
    }
    results.push(graded);
    onCase(graded);
  }
  const summary = summarise(results, set, mode, { strict });
  const ruleFailures = ruleResults.filter((r) => r.status === 'fail');
  if (ruleFailures.length) {
    summary.problems.push(`prompt rules failed: ${ruleFailures.map((r) => r.id).join(', ')}`);
    summary.ok = false;
  }
  return { set: { name: set.set, site: set.site, alias: set.alias, version: set.version }, mode, depth, smoke, ruleResults, results, summary };
}
