// B-060 (gaps T-550, T-551, T-558): under load WebKit and Firefox fail by the 30 s default timeout, never by an assertion. The fix is a config
// change (an explicit timeout; SS_PW_WORKERS to cap workers), not a retry that hides a real failure. This reads every Playwright config in the
// repository: one that runs Firefox or WebKit must set a test timeout of at least 60 s, and none may retry (docs/testing.md §13) except the
// screen-reader config, whose one CI retry is written into testing.md §8.2.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The shortest test timeout a config that runs Firefox or WebKit may set, ms. A test setting, not a product number (docs/bugs.md B-060). */
const LOADED_MACHINE_TIMEOUT_MS = 60_000;
const SKIP = new Set(['node_modules', '.cache', 'dist', '.git', 'sites', 'test-results']);

interface Verdict {
  runsFirefoxOrWebkit: boolean;
  timeoutMs: number | undefined;
  retries: string | undefined;
}

/** The text with every `key: { ... }` object cut out, braces matched (a template string's ${port} is balanced, so it counts). */
function without(text: string, key: string): string {
  const start = new RegExp(`${key}\\s*:\\s*\\{`).exec(text);
  if (start === null) return text;
  let depth = 0;
  let end = start.index + start[0].length - 1;
  for (; end < text.length; end += 1) {
    if (text[end] === '{') depth += 1;
    if (text[end] === '}') depth -= 1;
    if (depth === 0) break;
  }
  return without(text.slice(0, start.index) + text.slice(end + 1), key);
}

/** What a config says about its engines, its own test timeout (not the web server's or expect's) and its retries. Comments are ignored. */
export function judge(source: string): Verdict {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const own = without(without(text, 'webServer'), 'expect');
  const timeout = /(?<![\w.])timeout\s*:\s*([\d_]+)(?:\s*\*\s*([\d_]+))?/.exec(own);
  const ms = timeout === null ? undefined : Number((timeout[1] ?? '').replaceAll('_', '')) * (timeout[2] === undefined ? 1 : Number(timeout[2].replaceAll('_', '')));
  return {
    runsFirefoxOrWebkit: /name\s*:\s*'(?:e2e-)?(?:firefox|webkit)'/.test(text),
    timeoutMs: ms,
    retries: /retries\s*:\s*([^,\n}]+)/.exec(text)?.[1]?.trim(),
  };
}

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
function configs(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (SKIP.has(entry)) return [];
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return configs(full);
    return /^playwright.*\.config\.ts$/.test(entry) ? [full] : [];
  });
}
const all = [...configs(join(REPO, 'packages')), ...configs(join(REPO, 'tests')), ...readdirSync(REPO).filter((f) => /^playwright.*\.config\.ts$/.test(f)).map((f) => join(REPO, f))];
const name = (f: string): string => relative(REPO, f).split(sep).join('/');
/** testing.md §8.2: the screen-reader run gets one retry on a runner flake in CI, and none on a machine of ours. */
const RETRY_EXCEPTIONS = new Set(['tests/sr/playwright.sr.config.ts']);

describe('Playwright configs under load (B-060)', () => {
  it('finds the configs (the checks below see something)', () => {
    expect(all.length).toBeGreaterThanOrEqual(15);
  });

  it('every config that runs Firefox or WebKit sets a test timeout of at least 60 s', () => {
    const short = all.flatMap((f) => {
      const v = judge(readFileSync(f, 'utf8'));
      return v.runsFirefoxOrWebkit && (v.timeoutMs === undefined || v.timeoutMs < LOADED_MACHINE_TIMEOUT_MS) ? [`${name(f)}: ${v.timeoutMs ?? 'no timeout set'}`] : [];
    });
    expect(short).toEqual([]);
  });

  it('no config retries a failing test (retries 0 or unset), except the screen-reader run', () => {
    const retrying = all.flatMap((f) => {
      const r = judge(readFileSync(f, 'utf8')).retries;
      return r !== undefined && r !== '0' && !RETRY_EXCEPTIONS.has(name(f)) ? [`${name(f)}: retries ${r}`] : [];
    });
    expect(retrying).toEqual([]);
  });

  it('negative: the judge sees a missing timeout, a short one, the web server\'s own, a retry, and ignores a comment', () => {
    const engines = "projects: [{ name: 'webkit' }],";
    expect(judge(`defineConfig({ ${engines} })`)).toMatchObject({ runsFirefoxOrWebkit: true, timeoutMs: undefined });
    expect(judge(`defineConfig({ timeout: 30_000, ${engines} })`).timeoutMs).toBe(30_000);
    expect(judge(`defineConfig({ webServer: { timeout: 120_000 }, expect: { timeout: 90_000 }, ${engines} })`).timeoutMs).toBeUndefined();
    expect(judge(`defineConfig({ timeout: 5 * 60_000, ${engines} })`).timeoutMs).toBe(300_000);
    expect(judge('defineConfig({ retries: 2 })').retries).toBe('2');
    expect(judge('// timeout: 90_000\ndefineConfig({ retries: 0 })')).toMatchObject({ timeoutMs: undefined, retries: '0', runsFirefoxOrWebkit: false });
  });
});
