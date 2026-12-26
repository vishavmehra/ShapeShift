#!/usr/bin/env node
// Model evals through the local proxy (docs/models.md 9, docs/prompts.md 8).
//
//   npm run eval:concierge            the hotel Concierge, against the proxy MOCK (costs nothing)
//   npm run eval:steward              the Steward, against the proxy MOCK
//   npm run eval:taxi                 the Harbour Taxis agents, against the proxy MOCK
//   npm run eval:concierge -- --live  the first 5 cases with a REAL provider: Nebius first (NEW-18), the paid fallback only if it fails
//
// First start the proxy in mock mode, in another terminal:   npm run dev:mock -w @shapeshift/proxy
//   (port 8881 serves the hotel, 8882 the taxi, 8883 the Steward: `npm run dev:mock -w @shapeshift/proxy steward`)
//
// For a LIVE run, start the proxy WITHOUT the mock and with real keys in packages/proxy/.dev.vars (never printed here):
//   npx wrangler pages dev ... as in docs/env.template.md, or any proxy at /llm/v1 whose /llm/health lists real providers.
//
// Options
//   --live               a real provider through the proxy chain (BYOK, Nebius, Anthropic): the proxy needs NEBIUS_API_KEY, so the
//                        free-quota provider answers. Without --live the run refuses to start unless the proxy says it is the mock.
//   --base <url>         the proxy's origin (default: the site port for the set)
//   --cases <a,b>        only these case ids or group names (facts, refusal, language, length, action, injection, privacy)
//   --limit <n>          only the first n cases. A live run is limited to 5 unless you pass --limit, --cases or --all
//   --all                every case (mock) or every case against the real provider (live). The mock default is a sample, the first case of each group, because the proxy
//                        lets a provider start about ten calls a minute (the whole set runs in process under `npm run test:evals`)
//   --pace-ms <n>        least wait between proxy calls (default 6500, under the provider limit)
//   --depth <first|full> mock default "first" (one call per case: the local proxy allows few calls a minute);
//                        live default "full". `--depth full` against the mock runs the whole tool loop.
//   --strict             live: exit 1 on any failed case, not only on the documented pass criteria
//   --judge              live: also ask the model to grade cases that have a rubric (advisory, never changes the result)
//   --verbose            print each question and reply
//   --json               print the result as JSON on stdout (the report goes to stderr)
//   --retry-wait-ms <n>  wait before retrying a 429 (default 15000)
// Exit code: 0 ok, 1 criteria not met or a case could not run, 2 could not start.
import { createClient } from './lib/proxy-client.mjs';
import { caseLine, formatReport, verboseBlock } from './lib/report.mjs';
import { SET_NAMES, loadSet, runSet } from './lib/run-set.mjs';
import { preflight } from './lib/preflight.mjs';
import { limitFor } from './lib/live-limit.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const setName = argv.find((a) => !a.startsWith('--') && SET_NAMES.includes(a));
const usage = (message) => {
  console.error(`${message}\nusage: node tests/evals/run.mjs <${SET_NAMES.join('|')}> [--live] [--base url] [--cases a,b] [--limit n] [--all] [--pace-ms n] [--depth first|full] [--strict] [--judge] [--verbose] [--json]`);
  process.exit(2);
};
if (!setName) usage('Name a set.');

const mode = flag('--live') ? 'live' : 'mock';
const set = loadSet(setName);
const base = (value('--base') ?? set.defaultBase).replace(/\/$/, '');
const depth = value('--depth') ?? (mode === 'live' ? 'full' : 'first');
if (!['first', 'full'].includes(depth)) usage('--depth is first or full.');
const log = flag('--json') ? console.error : console.log;
const wait = Number(value('--retry-wait-ms') ?? 15_000);
const pace = Number(value('--pace-ms') ?? 6_500);

const client = createClient({ base, retryWaitMs: wait, minIntervalMs: pace, onWait: (m) => log(`  ... ${m}`) });
try {
  await preflight(client, mode);
} catch (error) {
  console.error(`eval:${setName}: ${error.message}`);
  process.exit(2);
}
const only = value('--cases')?.split(',').filter(Boolean);
// A live run is small by default (NEW-18): five cases, which is about twenty calls to Nebius. --limit, --cases or --all widen it.
const limit = limitFor(mode, { limit: value('--limit') ? Number(value('--limit')) : undefined, only, all: flag('--all') });
if (mode === 'live') {
  const n = limit ?? only?.length ?? set.cases.length;
  log(`LIVE run: about ${n * 4} model calls for ${n} case(s) (more with --judge), through the proxy chain: Nebius first. This spends provider quota.`);
}
const smoke = mode === 'mock' && !flag('--all') && !only && !limit;
const run = await runSet({
  setName, client, mode, depth, smoke, strict: flag('--strict'), useJudge: flag('--judge'),
  ...(only ? { only } : {}), ...(limit ? { limit } : {}),
  onCase: (r) => {
    log(caseLine(r));
    if (flag('--verbose')) log(verboseBlock(r));
  },
});
log('');
log(formatReport(run));
log(`proxy calls: ${client.stats.calls}, sessions: ${client.stats.sessions}, rate-limit retries: ${client.stats.retries}`);
if (flag('--json')) console.log(JSON.stringify(run, null, 2));
process.exit(run.summary.ok ? 0 : 1);
