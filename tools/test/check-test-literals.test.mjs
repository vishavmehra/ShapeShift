// tools/check-test-literals.mjs and tools/lib/unit-conventions.mjs (gaps T-532, T-557; docs/testing.md 3.1): the unit-test conventions, each with a case
// that must be refused and a case that must pass. Three families share one baseline:
//   literal   a clock or wait call with a number that equals a thresholds.ts value (Playwright clock, vi.advanceTimersByTime, waitForTimeout)
//   sleep     a real setTimeout wait of 10 ms or more in a unit test that never installs fake timers
//   network   a socket of the test's own (new WebSocket, the node http(s) client, net, dns) or fetch of an absolute URL that is not this machine
// The lib is called in process; the command is started once per tree (a process start is slow on a busy machine).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { MIN_SLEEP_MS, UNIT_TEST_FILE, conventionHits } from '../lib/unit-conventions.mjs';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const labels = (code, file = 'x.test.ts') => conventionHits(code, file).map((h) => h.label).sort();

describe('real waits: setTimeout without fake timers', () => {
  it('a real wait of MIN_SLEEP_MS or more is a hit, in any of its usual shapes', () => {
    expect(MIN_SLEEP_MS).toBe(10);
    expect(labels('await new Promise((r) => setTimeout(r, 50));')).toEqual(['real-sleep setTimeout(50)']);
    expect(labels('await new Promise((r) => setTimeout(() => { done = true; r(); }, 1_500));')).toEqual(['real-sleep setTimeout(1500)']);
    expect(labels('await new Promise((r) => setTimeout(r, late + 300));')).toEqual(['real-sleep setTimeout(300)']);
    expect(labels('await new Promise((r) => globalThis.setTimeout(r, 10));')).toEqual(['real-sleep setTimeout(10)']);
  });
  it('a yield (0 to 9 ms), a named delay and a clear-timer call are not hits', () => {
    expect(labels('await new Promise((r) => setTimeout(r, 0));')).toEqual([]);
    expect(labels('await new Promise((r) => setTimeout(r, 9));')).toEqual([]);
    expect(labels('await new Promise((r) => setTimeout(r, WAIT_MS));')).toEqual([]);
    expect(labels('setTimeout(r);')).toEqual([]);
    expect(labels('clearTimeout(timer);')).toEqual([]);
  });
  it('a file that installs fake timers is not looked at (the proxy budget test keeps a real wait on purpose)', () => {
    expect(labels("vi.useFakeTimers();\nconst real = setTimeout;\nawait new Promise((r) => real(r, 50));\nawait new Promise((r) => setTimeout(r, 50));")).toEqual([]);
    expect(labels("t.mock.timers.enable();\nawait new Promise((r) => setTimeout(r, 50));", 'x.test.mjs')).toEqual([]);
  });
  it('the same words in a string or a comment are not hits (a fixture for a guard is not a wait)', () => {
    expect(labels("const fixture = 'setTimeout(() => go(), 250);';")).toEqual([]);
    expect(labels('const fixture = `await new Promise((r) => setTimeout(r, 250));`;')).toEqual([]);
  });
});

describe('no network: a unit test opens no socket of its own', () => {
  it('each way to open one is a hit, named', () => {
    expect(labels("const s = new WebSocket('wss://x.test');")).toEqual(['network new WebSocket']);
    expect(labels('const x = new XMLHttpRequest();')).toEqual(['network new XMLHttpRequest']);
    expect(labels("const e = new EventSource('/sse');")).toEqual(['network new EventSource']);
    expect(labels("http.get('http://x.test', cb);")).toEqual(['network http.get']);
    expect(labels("https.request({ host: 'x.test' }, cb);")).toEqual(['network https.request']);
    expect(labels('net.connect(80, host);')).toEqual(['network net.connect']);
    expect(labels("await dns.lookup('x.test');")).toEqual(['network dns.lookup']);
    expect(labels("await fetch('https://api.example.net/v1');")).toEqual(['network fetch(external URL)']);
    expect(labels('await fetch(`http://api.example.net/v1`);')).toEqual(['network fetch(external URL)']);
  });
  it('this machine, a relative URL, a built URL and a fake that is passed in are not hits', () => {
    expect(labels("await fetch('http://127.0.0.1:8881/x');")).toEqual([]);
    expect(labels("await fetch('http://localhost:3000/x');")).toEqual([]);
    expect(labels("await fetch('/x');")).toEqual([]);
    expect(labels('await fetch(url);')).toEqual([]);
    expect(labels('await fetch(`${base}/x`);')).toEqual([]);
    expect(labels("const r = run({ fetch: vi.fn(async () => new Response('ok')) });")).toEqual([]);
    expect(labels('class FakeWebSocket {}\nconst s = new FakeWebSocket();')).toEqual([]);
  });
  it('an object member that shares a client name does not break the scan', () => {
    expect(labels('constructor.includes(1); toString.call(x); const d = { get: 1 }; d.get(2);')).toEqual([]);
  });
});

describe('which files are unit tests', () => {
  it('*.test.ts and *.test.mjs only (a Playwright spec or a helper is not)', () => {
    for (const ok of ['a.test.ts', 'tools/test/b.test.mjs', 'packages/core/test/x/y.test.ts']) expect(UNIT_TEST_FILE.test(ok), ok).toBe(true);
    for (const no of ['a.spec.ts', 'a.pw.ts', 'support/fixture.ts', 'a.test.js.map']) expect(UNIT_TEST_FILE.test(no), no).toBe(false);
  });
});

// ---- the command, over a throwaway tree ----------------------------------------------------------------------------------------------------
const THRESHOLDS = 'export const SLOW_NOTICE_MS = 1_000;\nexport const DIALOG_ARM_MS = 500;\nexport const SMALL = 5;\n';
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-literals-'));
  scratch.push(dir);
  for (const [rel, text] of Object.entries({ 'packages/core/src/config/thresholds.ts': THRESHOLDS, ...files })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
/** Adds (or replaces) one file in a tree made by tree(). */
const put = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const exec = (dir, ...args) => {
  const r = spawnSync(process.execPath, [join(tools, 'check-test-literals.mjs'), '--root', dir, ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const SPAWN_LIMIT_MS = 60_000; // bounds the wait for a slow process start, not the check
// Built with a placeholder: this file must not itself contain `advanceTimersByTimeAsync(<number>)`, which the guard would read as a hit.
const advance = (ms) => `await vi.advanceTimersByTimeAsync(${ms});\n`;
const CLEAN = {
  'packages/core/test/a.test.ts': "import { SLOW_NOTICE_MS } from '../src/config/thresholds';\nvi.useFakeTimers();\nawait vi.advanceTimersByTimeAsync(SLOW_NOTICE_MS);\n",
  'packages/proxy/test/b.test.ts': "await run({ fetch: fake });\nawait new Promise((r) => setTimeout(r, 0));\n",
};

describe('the command', { timeout: SPAWN_LIMIT_MS }, () => {
  it('a clean tree passes once its baseline exists; without a baseline it says so (exit 2)', () => {
    const dir = tree(CLEAN);
    expect(exec(dir).code).toBe(2);
    expect(exec(dir, '--write').code).toBe(0);
    const again = exec(dir);
    expect(again.code).toBe(0);
    expect(again.out).toContain('0 hit(s)');
  });
  it('a literal that equals a threshold, a real wait and a socket are refused, each with its own hint; the baseline then accepts them and a fix is noticed', () => {
    const dir = tree(CLEAN);
    exec(dir, '--write');
    put(dir, 'packages/core/test/c.test.ts', advance(1000));
    put(dir, 'packages/cli/test/d.test.ts', "await new Promise((r) => setTimeout(r, 40));\nconst s = new WebSocket('wss://x.test');\n");
    const bad = exec(dir);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/c\.test\.ts \| advanceTimersByTimeAsync\(1000\) = SLOW_NOTICE_MS: 1 use\(s\), baseline 0.*Use the constant from config\/thresholds\.ts/);
    expect(bad.out).toMatch(/d\.test\.ts \| real-sleep setTimeout\(40\): 1 use\(s\).*fake timers/);
    expect(bad.out).toMatch(/d\.test\.ts \| network new WebSocket: 1 use\(s\).*opens no socket/);
    expect(exec(dir, '--write').code).toBe(0);
    expect(exec(dir).code).toBe(0);
    const baseline = JSON.parse(readFileSync(join(dir, 'tools/test-literals-baseline.json'), 'utf8')).known;
    expect(Object.keys(baseline).sort()).toEqual([
      'packages/cli/test/d.test.ts | network new WebSocket',
      'packages/cli/test/d.test.ts | real-sleep setTimeout(40)',
      'packages/core/test/c.test.ts | advanceTimersByTimeAsync(1000)',
    ]); // the key has no constant names, so a new threshold of the same value cannot make an entry look gone
    put(dir, 'packages/cli/test/d.test.ts', 'export const fixed = 1;\n');
    const gone = exec(dir);
    expect(gone.code).toBe(1);
    expect(gone.out).toContain('listed 1 time(s) in the baseline but fewer found');
  });
  it('a new threshold with the same value does not turn an old entry into a failure', () => {
    const dir = tree({ ...CLEAN, 'packages/core/test/c.test.ts': advance(500) });
    exec(dir, '--write');
    put(dir, 'packages/core/src/config/thresholds.ts', `${THRESHOLDS}export const HEAD_LOST_FACE_MS = 500;\n`);
    expect(exec(dir).code).toBe(0);
  });
});
