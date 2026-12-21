// Static guards from scratchpad/reports/security-2026-12-21b.txt (S1, S2, S3). Written test-first:
//   S1 tools/check-core-surface.mjs   packages/core/src and the bundle: no provider hosts, browser
//                                     storage, or network/worker/dynamic-import primitives
//   S2 tools/check-site-sources.mjs   site JS: no provider hosts and no BYOK storage keys
//   S3 tools/check-key-literals.mjs   shipped JS/HTML/JSON: no full-length API key literal
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-static-'));
  scratch.push(dir);
  return dir;
};
const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
  return join(dir, rel);
};
const run = (script, args = [], env = {}) => {
  const r = spawnSync(process.execPath, [join(tools, script), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const HOSTS = [
  'api.otari.ai',
  'eu.api.otari.ai',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.groq.com',
  'api.anthropic.com',
];

describe('S1 check-core-surface', () => {
  const s1 = (code, name = 'a.ts') => {
    const dir = tmp();
    write(dir, `src/${name}`, code);
    return run('check-core-surface.mjs', [join(dir, 'src')]);
  };

  it('passes clean code, including words that only contain a banned name', () => {
    const r = s1(
      [
        "import { x } from './x';",
        "import type { Y } from './y';",
        'const meta = import.meta.url;',
        'export function prefetch(u: string) { return refetch(u) + fetchPlan(u) + reimport(u); }',
        'class IntentEventSource {}',
        'class MyWebSocketLike {}',
        "const label = 'localStorageless';",
        'const doc = { cookieJar: 1 };',
      ].join('\n'),
    );
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  const cases = [
    ...HOSTS.map((h) => [h, `const u = 'https://${h}/v1';`]),
    ['nsweb-byok', "const k = 'nsweb-byok-profiles-v1';"],
    ['localStorage', "const v = localStorage.getItem('x');"],
    ['sessionStorage', "sessionStorage.setItem('x', y);"],
    ['document.cookie', 'const c = document.cookie;'],
    ['fetch(', "await fetch('/x');"],
    ['fetch(', "await globalThis.fetch ('/x');"],
    ['XMLHttpRequest', 'const x = new XMLHttpRequest();'],
    ['WebSocket', "const s = new WebSocket('wss://x');"],
    ['EventSource', "const s = new EventSource('/x');"],
    ['sendBeacon', "navigator.sendBeacon('/x', d);"],
    ['importScripts', "importScripts('x.js');"],
    ['new Worker', "const w = new Worker('w.js');"],
    ['import(', "const m = await import('./lazy');"],
  ];
  it.each(cases)('fails on %s and names file, line and rule', (label, code) => {
    const r = s1(`// line one is clean\n${code}\n`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`a\\.ts:2:\\d+ ${esc(label)}`));
  });

  it('ignores comments, even after a regex literal that holds a quote', () => {
    const r = s1(
      [
        '// never use localStorage here',
        '/* fetch( is banned; so is document.cookie */',
        "const re = /['\"]/; // localStorage",
        'export const a = 1; /* api.openai.com */',
      ].join('\n'),
    );
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  it('does not ignore a string that merely looks like a comment', () => {
    const r = s1("const s = '// localStorage';\n");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/localStorage/);
  });

  it('checks a minified bundle given as a file', () => {
    const dir = tmp();
    const file = write(dir, 'shapeshift.js', 'var a=1;async function b(){return fetch("/x")}');
    const r = run('check-core-surface.mjs', [file]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/fetch\(/);
  });

  it('fails on a missing path and on a folder with no source file, so a wrong path cannot pass', () => {
    const dir = tmp();
    expect(run('check-core-surface.mjs', [join(dir, 'nope')]).code).toBe(1);
    write(dir, 'empty/readme.txt', 'x');
    const r = run('check-core-surface.mjs', [join(dir, 'empty')]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no source files/);
  });

  it('passes the real packages/core/src with no arguments', () => {
    const r = run('check-core-surface.mjs');
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });
});

describe('S2 check-site-sources', () => {
  const site = (files) => {
    const sites = tmp();
    write(sites, 'hotel/agent-manifest.json', '{}');
    for (const [rel, text] of Object.entries(files)) write(sites, `hotel/${rel}`, text);
    return run('check-site-sources.mjs', [sites]);
  };

  it('passes a clean site', () => {
    const r = site({ 'js/a.js': 'export const a = 1;\n', 'backend/b.js': 'export const b = 2;\n', 'site-actions.js': 'export const c = 3;\n' });
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  it.each(HOSTS)('fails on %s in site code', (host) => {
    const r = site({ 'js/a.js': `const u = 'https://${host}/v1';\n` });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`hotel[\\\\/]js[\\\\/]a\\.js:1:\\d+ ${esc(host)}`));
  });

  it.each([
    ['backend/b.js', "const k = 'nsweb-byok-profiles-v1';"],
    ['src/c.js', "const k = 'nsweb_byok_profiles_v1';"],
    ['site-actions.js', "const k = 'nsweb-byok';"],
    ['bridge/bridge-actions.js', "const k = 'nsweb-byok';"],
  ])('fails on a BYOK storage key in %s', (rel, code) => {
    const r = site({ [rel]: `${code}\n` });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/nsweb[-_]byok/);
  });

  it('skips vendored runtime, the generated engine copy, tests and node_modules', () => {
    const banned = "const u = 'https://api.openai.com/v1'; const k = 'nsweb-byok';\n";
    const r = site({
      'js/a.js': 'export const a = 1;\n',
      'runtime/byok.js': banned,
      'shapeshift/shapeshift.js': banned,
      'test/t.test.mjs': banned,
      'node_modules/p/index.js': banned,
    });
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  it('ignores comments', () => {
    expect(site({ 'js/a.js': '// calls api.openai.com in the runtime, not here\nexport const a = 1;\n' }).code).toBe(0);
  });

  it('covers every site and fails when there are none or the folder is missing', () => {
    const sites = tmp();
    write(sites, 'hotel/agent-manifest.json', '{}');
    write(sites, 'hotel/js/a.js', 'export const a = 1;\n');
    write(sites, 'taxi/agent-manifest.json', '{}');
    write(sites, 'taxi/js/a.js', "const u = 'https://openrouter.ai';\n");
    const r = run('check-site-sources.mjs', [sites]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/taxi/);
    expect(run('check-site-sources.mjs', [tmp()]).code).toBe(1);
    expect(run('check-site-sources.mjs', [join(tmp(), 'nope')]).code).toBe(1);
  });

  it('reads the folder from SHAPESHIFT_SITES_DIR when no argument is given', () => {
    const sites = tmp();
    write(sites, 'hotel/agent-manifest.json', '{}');
    write(sites, 'hotel/js/a.js', "const u = 'https://api.groq.com';\n");
    expect(run('check-site-sources.mjs', [], { SHAPESHIFT_SITES_DIR: sites }).code).toBe(1);
  });

  it('passes the real sites with no arguments', () => {
    const r = run('check-site-sources.mjs');
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });
});

describe('S3 check-key-literals', () => {
  // Built from pieces so this file holds no key-shaped literal itself.
  const a = (n) => 'a'.repeat(n);
  const KEYS = [
    ['otk_', `otk_${a(32)}`],
    ['sk-or-', `sk-or-v1-${a(40)}`],
    ['sk-ant-', `sk-ant-api03-${a(40)}`],
    ['sk-', `sk-${a(48)}`],
    ['sk-', `sk-proj-${a(60)}`],
    ['AIza', `AIza${a(35)}`],
    ['gsk_', `gsk_${a(52)}`],
    ['hf_', `hf_${a(34)}`],
  ];
  const s3 = (rel, text) => {
    const dir = tmp();
    return run('check-key-literals.mjs', [write(dir, rel, text)]);
  };

  it.each(KEYS)('fails on a full-length %s key, never prints it', (prefix, key) => {
    const r = s3('site/js/x.js', `const k = "${key}";\n`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`x\\.js:1:\\d+ ${esc(prefix)}`));
    expect(r.out).not.toContain(key);
    expect(r.out).not.toContain(key.slice(0, 14));
  });

  it('finds a key in HTML, in JSON, and inside a comment', () => {
    expect(s3('p.html', `<script>var k = "${KEYS[5][1]}"</script>`).code).toBe(1);
    expect(s3('m.json', `{"k":"${KEYS[6][1]}"}`).code).toBe(1);
    expect(s3('a.js', `// token ${KEYS[7][1]}\n`).code).toBe(1);
  });

  it('passes placeholders, short prefixes, and words that merely end in a prefix', () => {
    const r = s3(
      'a.js',
      [
        'const hints = ["sk-...", "sk-or-v1-...", "otk_xxxx", "AIza...", "gsk_xxx", "hf_xxx", "sk-ant-..."];',
        'const css = "risk-based-assessment-of-things, disk-usage-monitoring-long-name, --sk-circle-fade-in-long";',
        'const id = "task-force-capable-of-long-names";',
      ].join('\n'),
    );
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  it('skips test folders and node_modules, which hold sentinel keys by design', () => {
    const dir = tmp();
    write(dir, 'site/test/t.js', `const k = "${KEYS[3][1]}";`);
    write(dir, 'site/node_modules/p/index.js', `const k = "${KEYS[3][1]}";`);
    write(dir, 'site/js/ok.js', 'export const a = 1;');
    const r = run('check-key-literals.mjs', [join(dir, 'site')]);
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });

  it('fails on a missing path and on a folder with no shipped file', () => {
    const dir = tmp();
    expect(run('check-key-literals.mjs', [join(dir, 'nope')]).code).toBe(1);
    write(dir, 'empty/readme.txt', 'x');
    expect(run('check-key-literals.mjs', [join(dir, 'empty')]).code).toBe(1);
  });

  it('passes the real shipped files with no arguments', () => {
    const r = run('check-key-literals.mjs');
    expect(r.out).toMatch(/ok/);
    expect(r.code).toBe(0);
  });
});
