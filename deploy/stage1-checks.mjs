// What the judges' Stage 1 sees on the PUBLIC side of a deployed site, as checks `deploy/smoke.mjs --stage1` can run. Node only, no
// dependencies, no model call. The pure parts (the *Problems functions) are tested in deploy/test/stage1-checks.test.mjs.
// competition-rules.md 12D1/12D2: the six public files must answer cross-origin (ACAO), the page needs a CSP with Trusted Types, a Cloudflare bot
// challenge counts as DOWN, the .json network must conform, a runtime file must be served and the page must offer the interaction interface.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHeaders } from './lib.mjs';

/** A plain Chrome string: a bot rule that only fires for "node" would be a false alarm; Stage 1 uses real Chrome. */
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
export const JUDGE_ORIGIN = 'https://judge.invalid'; // any origin that is not the site's own: ACAO must still be "*"
/** Page titles that start a bot challenge: the list in the pinned conformance/driver_scripts.mjs (CHALLENGE_TITLES). */
export const CHALLENGE_TITLES = ['Just a moment', 'Attention Required', 'Checking your browser', 'Vercel Security Checkpoint', 'DDoS-Guard', 'Access denied', 'Please wait'];
const PUBLIC_FILE_COUNT = 6; // agent-manifest.json, agent-mcp.json, links.json, <network>.network.json, two .well-known/nsdeploy*.json
const NETWORK_MIN_TOOLS = 1;

/** The URL paths a site's _headers gives Access-Control-Allow-Origin: the public files. */
export function acaoPaths(headersText) {
  return parseHeaders(headersText)
    .filter((rule) => rule.headers.some(([name]) => name.toLowerCase() === 'access-control-allow-origin'))
    .map((rule) => rule.pattern);
}

/** Why a Content-Security-Policy value would fail the Trusted Types promise ([] = fine). */
export function cspProblems(csp) {
  if (!csp) return ['no Content-Security-Policy header'];
  const out = [];
  if (!/(^|;)\s*require-trusted-types-for\s+'script'/.test(csp)) out.push("no require-trusted-types-for 'script'");
  if (!/(^|;)\s*trusted-types\s+[^;]*\bagentify-website\b/.test(csp)) out.push('trusted-types does not list agentify-website');
  if (/'unsafe-eval'/.test(csp)) out.push("script-src allows 'unsafe-eval'");
  if (!/(^|;)\s*frame-ancestors\s+'none'/.test(csp)) out.push("no frame-ancestors 'none'");
  return out;
}

/** '' when the answer is a normal page; else why it looks like a bot challenge (cf-mitigated header or a challenge title). */
export function challengeProblem(headers, text) {
  if ((headers.get('cf-mitigated') ?? '').toLowerCase().includes('challenge')) return 'cf-mitigated: challenge header';
  const title = /<title[^>]*>([^<]*)/i.exec(text)?.[1]?.trim() ?? '';
  const hit = CHALLENGE_TITLES.find((t) => title.toLowerCase().startsWith(t.toLowerCase()));
  return hit ? `challenge page titled "${title}"` : '';
}

/** Why a parsed .network.json is not a usable network ([] = fine): llm_config model, a tools array with the front man. */
export function networkProblems(net, frontMan) {
  if (net === null || typeof net !== 'object' || Array.isArray(net)) return ['not a JSON object'];
  const out = [];
  if (typeof net.llm_config?.model_name !== 'string' || net.llm_config.model_name === '') out.push('no llm_config.model_name');
  const tools = Array.isArray(net.tools) ? net.tools : [];
  if (tools.length < NETWORK_MIN_TOOLS) out.push('no tools array');
  if (!tools.some((t) => t?.name === frontMan)) out.push(`front man ${frontMan} is not a tool`);
  return out;
}

/** True when the home page has the runtime's mount point and loads an assistant script; returns that script's path or ''. */
export function assistantScript(html) {
  if (!/id=["']agent-app["']/.test(html)) return '';
  return /<script[^>]+type=["']module["'][^>]+src=["']([^"']*assistant\.js)["']/.exec(html)?.[1] ?? '';
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const get = (base, path, headers = {}) => fetch(base + path, { redirect: 'manual', headers: { 'User-Agent': BROWSER_UA, ...headers } });
const text = async (res) => (res.ok ? await res.text() : '');

/** Runs every public-side Stage 1 check; `result(ok, name, why)` prints and counts. `root` is the repository root. */
export async function runStage1Public({ base, site, root, result }) {
  const siteDir = join(root, 'sites', site);
  const headersFile = join(siteDir, '_headers');

  // 1. the six public files answer with ACAO "*" to a foreign Origin
  const paths = existsSync(headersFile) ? acaoPaths(readFileSync(headersFile, 'utf8')) : [];
  result(paths.length === PUBLIC_FILE_COUNT, `stage 1: sites/${site}/_headers gives ACAO to ${PUBLIC_FILE_COUNT} public files`, `found ${paths.length}`);
  const bad = [];
  for (const path of paths) {
    const res = await get(base, path, { Origin: JUDGE_ORIGIN }).catch(() => null);
    await res?.body?.cancel().catch(() => undefined);
    if (res?.status !== 200 || res.headers.get('access-control-allow-origin') !== '*') bad.push(`${path} ${res?.status ?? 'no answer'}`);
  }
  result(bad.length === 0 && paths.length > 0, 'stage 1: every public file answers 200 with Access-Control-Allow-Origin: *', bad.join(', '));

  // 2. the home page: CSP with Trusted Types, no bot challenge, the interaction interface
  const home = await get(base, '/', { Accept: 'text/html', Origin: JUDGE_ORIGIN }).catch(() => null);
  const html = home ? await text(home) : '';
  const csp = cspProblems(home?.headers.get('content-security-policy') ?? '');
  result(csp.length === 0, 'stage 1: the home page CSP enforces Trusted Types (agentify-website listed), no unsafe-eval, no framing', csp.join('; '));
  const challenge = home ? challengeProblem(home.headers, html) : 'no answer';
  result(challenge === '', 'stage 1: no Cloudflare bot challenge on the home page', challenge);
  const script = assistantScript(html);
  const code = script ? await get(base, `/${script.replace(/^\.?\//, '')}`).catch(() => null) : null;
  await code?.body?.cancel().catch(() => undefined);
  result(script !== '' && code?.status === 200 && /javascript/.test(code.headers.get('content-type') ?? ''), 'stage 1: the home page mounts #agent-app and its assistant script is served', script ? `script ${script} ${code?.status}` : 'no #agent-app or no assistant.js');

  // 3. the manifest and a conforming .json network
  const manifestRes = await get(base, '/agent-manifest.json').catch(() => null);
  const manifest = await manifestRes?.json().catch(() => null);
  const nets = Array.isArray(manifest?.networks) ? manifest.networks : [];
  result(nets.length > 0 && nets.every((n) => typeof n?.hocon === 'string' && n.hocon.endsWith('.network.json')), 'stage 1: agent-manifest.json lists networks that point at a .network.json file', `${nets.length} network(s)`);
  for (const n of nets) {
    const res = await get(base, `/${String(n.hocon).replace(/^\.?\//, '')}`).catch(() => null);
    const net = await res?.json().catch(() => null);
    const problems = res?.status === 200 ? networkProblems(net, n.front_man) : [`status ${res?.status}`];
    result(problems.length === 0, `stage 1: network ${n.name} is a served, conforming .json network`, problems.join('; '));
  }

  // 4. a runtime file, byte-identical to the pin (the full list is deploy/check-deployed-integrity.mjs)
  const pin = JSON.parse(readFileSync(join(root, 'tools', 'runtime-integrity.json'), 'utf8')).files;
  const runtimeRes = await get(base, '/runtime/engine.js').catch(() => null);
  const body = runtimeRes?.status === 200 ? Buffer.from(await runtimeRes.arrayBuffer()) : null;
  result(body !== null && sha(body) === pin['engine.js'], 'stage 1: /runtime/engine.js is served and equals the pinned hash', `status ${runtimeRes?.status}`);
}
