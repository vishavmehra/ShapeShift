// Facts about each site, read from the site's own files for the evidence pages: what its manifest says (network, peers, public MCP) and
// every action with its effect level. Nothing is written by hand, so a page cannot say more than the site declares. No personal data and
// no value is read: only names, effect levels and whether a contract carries a review step or reads personal details through sly_data.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACT_SITES = ['hotel', 'taxi', 'steward'];

/** The Steward declares its two actions inline (no contracts file); both are "read", and the source says so next to each name. */
function stewardActions(dir) {
  const text = readFileSync(join(dir, 'backend/steward-actions.js'), 'utf8');
  return [...text.matchAll(/\bname: "([a-z_]+)",[\s\S]*?\beffect: "(read|write|irreversible)"/g)].map(([, name, effect]) => ({
    name,
    effect,
    review: false,
    personal: false,
  }));
}

async function contractActions(dir) {
  const { contracts } = await import(pathToFileURL(join(dir, 'backend/contracts.js')).href);
  return Object.entries(contracts).map(([name, c]) => ({
    name,
    effect: c.effect,
    review: c.reviewDetails !== undefined,
    personal: c.slyReads !== undefined,
  }));
}

/** @returns {Promise<Array<{id, brand, network, frontMan, peerMode, peers, publicMcp, actions}>>} */
export async function siteFacts(root, ids = FACT_SITES) {
  const out = [];
  for (const id of ids) {
    const dir = join(root, 'sites', id);
    const manifest = JSON.parse(readFileSync(join(dir, 'agent-manifest.json'), 'utf8'));
    const [network] = manifest.networks;
    const tools = new Set(manifest.actions.agentTools);
    const found = existsSync(join(dir, 'backend/contracts.js')) ? await contractActions(dir) : stewardActions(dir);
    out.push({
      id,
      brand: manifest.brand,
      network: network.name,
      frontMan: network.front_man,
      peerMode: manifest.peer_policy.mode,
      peers: manifest.allowed_peers,
      publicMcp: manifest.agent_mcp.available === true,
      actions: found.map((a) => ({ ...a, tool: tools.has(a.name) })),
    });
  }
  return out;
}

/** The regression sweep of sites/hotel/attest/regression.json, cut down to what the page shows. null when no sweep was run. */
export function regressionFacts(root) {
  const path = join(root, 'sites/hotel/attest/regression.json');
  if (!existsSync(path)) return null;
  const r = JSON.parse(readFileSync(path, 'utf8'));
  return {
    seed: r.seed,
    niches: r.niches,
    trials: r.trials,
    agents: r.agents.map((a) => ({
      agent: a.agent,
      points: a.points.map((p) => ({ param: p.param, shaped: p.completion.shaped, aa: p.completion.aa, ratio: p.ratio.aa })),
    })),
  };
}

/**
 * The jobs of the CI workflow, read from .github/workflows/ci.yml (id and name): what the evidence pages list. [] if the file is absent.
 * A name built from the job's matrix (`e2e (${{ matrix.project }})`) is spelled out from that matrix's list, so the page never shows the template.
 */
export function ciFacts(root) {
  const path = join(root, '.github/workflows/ci.yml');
  if (!existsSync(path)) return [];
  const jobs = [];
  let inJobs = false;
  let inMatrix = false;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (/^jobs:\s*$/.test(line)) inJobs = true;
    else if (inJobs && /^\S/.test(line)) break;
    else if (inJobs && /^ {2}[a-z0-9_-]+:\s*$/.test(line)) {
      jobs.push({ id: line.trim().slice(0, -1), matrix: {} });
      inMatrix = false;
    } else if (inJobs && jobs.length && /^ {4}name:/.test(line)) jobs.at(-1).name ??= line.replace(/^ {4}name:\s*/, '').replace(/^["']|["']$/g, '');
    else if (inJobs && jobs.length && /^ {6}matrix:\s*$/.test(line)) inMatrix = true;
    else if (inMatrix && /^ {8}[a-z0-9_-]+:\s*\[.*\]\s*$/.test(line)) {
      const [key, list] = /^ {8}([a-z0-9_-]+):\s*\[(.*)\]/.exec(line).slice(1);
      jobs.at(-1).matrix[key] = list.split(',').map((v) => v.trim()).join(', ');
    } else if (inMatrix && !/^ {8}/.test(line)) inMatrix = false;
  }
  return jobs.map((j) => ({ id: j.id, name: (j.name ?? j.id).replace(/\$\{\{\s*matrix\.([a-z0-9_-]+)\s*\}\}/g, (all, key) => j.matrix[key] ?? all) }));
}

/**
 * The latest CI run, if someone saved it: .cache/conformance/ci.json from `gh run view <id> --json conclusion,createdAt,jobs,url`.
 * // VERIFY IN GITHUB CLI: these four field names (conclusion, createdAt, jobs[].name and .conclusion, url) in `gh run view --json`.
 * Null when there is no file. Only the address, the date, the result and each job's result are kept.
 */
export function ciRun(root) {
  const path = join(root, '.cache/conformance/ci.json');
  if (!existsSync(path)) return null;
  const r = JSON.parse(readFileSync(path, 'utf8'));
  return {
    url: String(r.url),
    date: String(r.createdAt).slice(0, 10),
    result: String(r.conclusion),
    jobs: (r.jobs ?? []).map((j) => ({ name: String(j.name), result: String(j.conclusion) })),
  };
}
