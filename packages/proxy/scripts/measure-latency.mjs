#!/usr/bin/env node
// T-723 (models.md section 9D): measures the Concierge's latency THROUGH a running local proxy, one provider at a time, and prints the
// row for the table. It sends short fixed prompts (one plain, one with a tool) and prints only counts and milliseconds: no prompt,
// no answer text, no cookie and no key. The keys live in packages/proxy/.dev.vars, which only wrangler reads.
//
// It SPENDS REAL PROVIDER QUOTA (default 10 plain + 10 tool calls per run, paced). Run it yourself; nothing runs it automatically.
//
//   Terminal 1, from the repository root (one provider per run: nebius, anthropic; anthropic is paid):
//     node packages/proxy/scripts/dev-mock.mjs hotel --real nebius
//   Terminal 2:
//     node packages/proxy/scripts/measure-latency.mjs --base http://127.0.0.1:8881 --label "ss-concierge Nebius Qwen3-30B"
//   Then stop terminal 1 (Ctrl+C) and repeat with `--real anthropic`.
//   Options: --runs <n per kind, default 10>  --gap-ms <pause between calls, default 7000: the per-visitor limit is 10 a minute>
//            --origin <url, default the base>  --allow-remote (without it only localhost / 127.0.0.1 is accepted, so a typo
//            cannot spend the production daily cap)
// The Moonshine and Face Landmarker rows are measured in a browser, not here (tests/perf).
import { budgetVerdict, summarise, tableRow } from './lib/latency-stats.mjs';

// Equal to BUDGETS in src/config.ts (test/latency-stats.test.ts pins that): models.md section 3.1.
const PROMPT_TOKENS = [1500, 3000];
const FIRST_TOKEN_TARGET_MS = 4000; // models.md section 9D: spoken first sentence <= 4 s p95
const SSE_MS = 60_000; // Stage 1 allows 60 s for the model
const RETRY_AFTER_429_MS = 20_000;

const argv = process.argv.slice(2);
const value = (name, def) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : def);
const base = String(value('--base', '')).replace(/\/$/, '');
const runs = Number(value('--runs', 10));
const gapMs = Number(value('--gap-ms', 7000));
const label = String(value('--label', 'ss-concierge'));
const origin = String(value('--origin', base));
if (!/^https?:\/\//.test(base) || !Number.isInteger(runs) || runs < 1 || runs > 50 || !(gapMs >= 0)) {
  console.error('usage: node measure-latency.mjs --base http://127.0.0.1:8881 [--runs 10] [--gap-ms 7000] [--label text] [--origin url] [--allow-remote]');
  process.exit(2);
}
if (!argv.includes('--allow-remote') && !/^(localhost|127\.0\.0\.1)$/.test(new URL(base).hostname)) {
  console.error('refusing a non-local base without --allow-remote (it would spend a deployed proxy\'s daily cap)');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOOL = { type: 'function', function: { name: 'get_policy', description: 'Reads one hotel policy.', parameters: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] } } };
const KINDS = {
  plain: { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: 'Reply with the single word ok.' }] },
  tool: { model: 'ss-concierge', stream: true, tool_choice: 'auto', tools: [TOOL], messages: [{ role: 'user', content: 'Look up the check-in policy with the tool.' }] },
};

async function cookie() {
  const res = await fetch(`${base}/llm/v1/session`, { method: 'POST', redirect: 'manual', headers: { Origin: origin } });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('ss_sid='));
  if (!set) throw new Error(`no session cookie (status ${res.status}): is the proxy running, and is ${origin} in its SS_SITE_ORIGINS?`);
  return set.split(';')[0];
}

// One streamed call. Times are ms from just before the request; null = never seen. Returns counts only.
async function call(body, ck) {
  const t0 = performance.now();
  const out = { status: 0, firstByte: null, firstToken: null, done: null, tokensIn: null, tokensOut: null };
  const res = await fetch(`${base}/llm/v1/chat/completions`, {
    method: 'POST', redirect: 'manual', body: JSON.stringify(body), signal: AbortSignal.timeout(SSE_MS),
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: ck },
  });
  out.status = res.status;
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    return out;
  }
  const dec = new TextDecoder();
  const reader = res.body.getReader();
  let buf = '';
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    out.firstByte ??= performance.now() - t0;
    buf += dec.decode(chunk, { stream: true });
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') { out.done = performance.now() - t0; continue; }
      let j;
      try { j = JSON.parse(payload); } catch { continue; }
      const d = j.choices?.[0]?.delta;
      if (out.firstToken === null && d && ((typeof d.content === 'string' && d.content !== '') || (d.tool_calls?.length ?? 0) > 0)) out.firstToken = performance.now() - t0;
      if (j.usage) { out.tokensIn = j.usage.prompt_tokens ?? null; out.tokensOut = j.usage.completion_tokens ?? null; }
    }
  }
  return out;
}

const first = { plain: [], tool: [] };
const full = { plain: [], tool: [] };
const tokensIn = [];
let failed = 0;
const ck = await cookie();
for (const kind of Object.keys(KINDS)) {
  for (let i = 1; i <= runs; i += 1) {
    let r = await call(KINDS[kind], ck).catch(() => ({ status: 0 }));
    if (r.status === 429) { await sleep(RETRY_AFTER_429_MS); r = await call(KINDS[kind], ck).catch(() => ({ status: 0 })); }
    const ok = r.status === 200 && r.firstToken !== null && r.done !== null;
    if (!ok) failed += 1;
    else { first[kind].push(r.firstToken); full[kind].push(r.done); if (r.tokensIn !== null) tokensIn.push(r.tokensIn); }
    console.log(`${kind} ${i}/${runs}: status ${r.status}${ok ? `, first token ${Math.round(r.firstToken)} ms, done ${Math.round(r.done)} ms, tokens ${r.tokensIn ?? '?'} in / ${r.tokensOut ?? '?'} out` : ', FAILED'}`);
    await sleep(gapMs);
  }
}

const date = new Date().toISOString().slice(0, 10);
const all = [...first.plain, ...first.tool];
const allFull = [...full.plain, ...full.tool];
console.log('\nPaste into docs/models.md section 9D (plain and tool calls together; the per-kind numbers are below):');
console.log(tableRow(label, all, allFull, date));
for (const kind of Object.keys(KINDS)) {
  const s = summarise(first[kind]);
  console.log(`  ${kind}: ${s ? `first token p50 ${Math.round(s.p50)} ms, p95 ${Math.round(s.p95)} ms, max ${Math.round(s.max)} ms (n=${s.n})` : 'no successful call'}`);
}
const p95 = summarise(all)?.p95 ?? null;
console.log(`target: first token p95 <= ${FIRST_TOKEN_TARGET_MS} ms -> ${p95 === null ? 'not measured' : p95 <= FIRST_TOKEN_TARGET_MS ? 'met' : 'NOT met'}`);
const b = budgetVerdict(tokensIn, PROMPT_TOKENS);
console.log(b
  ? `prompt tokens in: min ${b.min}, median ${b.median}, max ${b.max}; ${b.inside} of ${b.n} inside the ${PROMPT_TOKENS[0]}-${PROMPT_TOKENS[1]} budget (models.md section 3.1; these prompts are tiny, the hotel turn measured 9.7k)`
  : 'prompt tokens in: no usage frame seen (that provider does not report usage on this path)');
console.log(`failed calls: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
