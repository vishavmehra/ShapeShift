// tools/check-hygiene-privacy.mjs (H5 to H9, H11) and the real-tree privacy guards: each rule with a passing and a failing
// case in a throwaway folder, then the same scripts over this repository. The real-tree cases are the "privacy test"
// for the rows in the gap tracker: no AT detection (T-354, T-359, T-365, T-366, T-450, T-467), 0 third-party
// scripts and 0 server stores (T-464), no Math.random (T-545), no HTML-from-string sink in the engine (T-465).
// Each group of bad cases is one tree with one file per case (one process start each: they are slow on a busy machine).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const TOML = '[[durable_objects.bindings]]\nname = "LIMITER"\nclass_name = "Limiter"\n';
const BASE = {
  'sites/hotel/agent-manifest.json': '{}\n',
  'sites/hotel/index.html': '<h1>Hotel</h1>\n<script type="module" src="/shapeshift/shapeshift.js"></script>\n<link rel="stylesheet" href="/shapeshift/shapeshift.css">\n',
  'sites/hotel/app.js': 'export const id = () => crypto.randomUUID();\n',
  'packages/core/src/a.ts': 'export const a = (el: HTMLElement, s: string) => { el.textContent = s; };\n',
  'packages/proxy/src/b.ts': 'export const b = 1;\n',
  'packages/proxy/functions/llm/v1/ok.js': 'export const ok = 1;\n',
  'packages/proxy/wrangler.toml': TOML,
};

/** The base tree with `extra` files added (or replaced), in a throwaway folder. */
function tree(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-privacy-'));
  scratch.push(dir);
  for (const [rel, text] of Object.entries({ ...BASE, ...extra })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const exec = (script, args) => {
  const r = spawnSync(process.execPath, [join(tools, script), ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const privacy = (extra) => exec('check-hygiene-privacy.mjs', ['--root', tree(extra)]);
/** The report line for a file named `name` (names are unique per case), or null. */
const failLine = (out, name) => out.split('\n').find((l) => l.startsWith('FAIL ') && l.includes(name)) ?? null;
/** Every case in `cases` ({ name: [file, content] }) must be reported once, under its own file name. */
function expectEachRefused(out, cases, shape) {
  for (const [name, [file]] of Object.entries(cases)) {
    const line = failLine(out, file.split('/').pop());
    expect(line, name).not.toBeNull();
    expect(line, name).toMatch(shape);
  }
}

describe('H5 third-party loads', () => {
  const page = (html) => `<h1>x</h1>${html}\n`;
  const bad = {
    'script src': ['sites/hotel/p1.html', page('<script src="https://cdn.example.net/x.js"></script>')],
    'script src, protocol-relative, single quotes': ['sites/hotel/p2.html', page("<script defer src='//cdn.example.net/x.js'></script>")],
    'script src, not first, unquoted': ['sites/hotel/p3.html', page('<script type=module async src=https://cdn.example.net/x.js></script>')],
    stylesheet: ['sites/hotel/p4.html', page('<link rel="stylesheet" href="https://fonts.example.net/css?family=A">')],
    'stylesheet, href first': ['sites/hotel/p5.html', page('<link href="https://fonts.example.net/a.css" rel="stylesheet">')],
    preconnect: ['sites/hotel/p6.html', page('<link rel="preconnect" href="https://fonts.example.net">')],
    preload: ['sites/hotel/p7.html', page('<link rel=preload as=font href="https://fonts.example.net/a.woff2">')],
    'inline @import': ['sites/hotel/p8.html', page('<style>@import url("https://fonts.example.net/a.css");</style>')],
    'inline url()': ['sites/hotel/p9.html', page('<style>.a{background:url(//img.example.net/a.png)}</style>')],
  };
  it('refuses each way of loading from another origin, once per page, without printing the address', () => {
    const r = privacy({
      ...Object.fromEntries(Object.values(bad)),
      'packages/core/src/two.css': '@import "https://fonts.example.net/a.css";\n.a{src:url(https://fonts.example.net/a.woff2)}\n',
    });
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /: 1 place\(s\) load something from another origin/);
    expect(failLine(r.out, 'two.css')).toMatch(/: 2 place/);
    expect(r.out).not.toContain('example.net');
  });
  it('lets a link to another site, a canonical link, a data: url and a relative url() through', () => {
    const r = privacy({
      'sites/hotel/ok.html':
        '<a href="https://example.org/x">out</a><link rel="canonical" href="https://example.org/"><link rel="icon" href="https://example.org/i.png"><img src="https://example.org/a.png">\n',
      'packages/core/src/ok.css': '.a{background:url(data:image/png;base64,AA)} .b{background:url("img/a.png")}\n@import "local.css";\n',
    });
    expect(r.out).toContain('(H5)');
    expect(r.code).toBe(0);
  });
});

describe('H6 Math.random', () => {
  const bad = {
    'a site script': ['sites/hotel/r1.js', 'export const id = () => String(Math.random());\n'],
    'engine code': ['packages/core/src/r2.ts', 'export const id = () => String(Math.random());\n'],
    'proxy source': ['packages/proxy/src/r3.ts', 'export const id = () => String(Math.random());\n'],
    'a proxy function': ['packages/proxy/functions/llm/v1/r4.js', 'export const id = () => String(Math.random());\n'],
    'the spaced spelling': ['sites/hotel/r5.js', 'const n = Math . random ();\n'],
    'the bracket spelling': ['sites/hotel/r6.js', "const n = Math['random']();\n"],
  };
  it('refuses Math.random however it is spelled, in every shipped folder', () => {
    const r = privacy(Object.fromEntries(Object.values(bad)));
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /Math\.random|place\(s\) use Math\.random/);
  });
  it('lets a comment, a longer name and a vendored example through', () => {
    const r = privacy({
      'sites/hotel/ok.js': '// never Math.random() here\nconst a = MyMath.random(); const b = Math.randomUUID;\n',
      'sites/examples/demo/app.js': 'export const x = Math.random();\n',
    });
    expect(r.out).toContain('(H6)');
    expect(r.code).toBe(0);
  });
});

describe('H7 server-side stores', () => {
  const bad = {
    'a KV namespace': ['deploy/pages/s1.toml', '[[kv_namespaces]]\nbinding = "K"\nid = "x"\n'],
    'a D1 database in an environment': ['deploy/pages/s2.toml', '[[env.production.d1_databases]]\nbinding = "D"\n'],
    'an R2 bucket (inline)': ['deploy/pages/s3.toml', 'r2_buckets = [{ binding = "R", bucket_name = "b" }]\n'],
    'a queue': ['deploy/pages/s4.toml', '[[queues.producers]]\nbinding = "Q"\n'],
    'analytics engine': ['deploy/pages/s5.toml', '[[analytics_engine_datasets]]\nbinding = "A"\n'],
    'the proxy file itself': ['packages/proxy/wrangler.dev.toml', `${TOML}\n[[kv_namespaces]]\nbinding = "K"\n`],
  };
  it('refuses every store binding, in the proxy file and in the deploy files', () => {
    const r = privacy(Object.fromEntries(Object.values(bad)));
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /: 1 place\(s\) bind a data store/);
  });
  it('lets Durable Objects and a commented-out binding through', () => {
    const r = privacy({ 'deploy/pages/ok.toml': `${TOML}# [[kv_namespaces]]\n# r2_buckets = []\n` });
    expect(r.out).toContain('(H7)');
    expect(r.code).toBe(0);
  });
  it('fails when there is no wrangler file at all, so a wrong path cannot pass', () => {
    const dir = tree();
    rmSync(join(dir, 'packages/proxy/wrangler.toml'));
    const r = exec('check-hygiene-privacy.mjs', ['--root', dir]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no wrangler file found/);
  });
});

describe('H8 HTML-from-string sinks in the engine', () => {
  const code = (line) => `export const f = (el: any, s: string) => { ${line} };\n`;
  const bad = {
    'an innerHTML assignment': ['packages/core/src/h1.ts', code('el.innerHTML = s;')],
    'an outerHTML assignment': ['packages/core/src/h2.ts', code('el.outerHTML = s;')],
    insertAdjacentHTML: ['packages/core/src/h3.ts', code("el.insertAdjacentHTML('beforeend', s);")],
    'document.write': ['packages/core/src/h4.ts', code('document.write(s);')],
    'document.writeln': ['packages/core/src/h5.ts', code('document.writeln(s);')],
    'a bracket access': ['packages/core/src/h6.ts', code("el['innerHTML'] = s;")],
    'a destructured name': ['packages/core/src/h7.ts', code('const { innerHTML } = el;')],
    'an object key': ['packages/core/src/h8.ts', code('Object.assign(el, { outerHTML: s });')],
    'a nested folder': ['packages/core/src/catalog/h9.ts', code('el.innerHTML = s;')],
  };
  it('refuses each sink, once per file', () => {
    const r = privacy(Object.fromEntries(Object.values(bad)));
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /: 1 place\(s\) build markup from a string/);
  });
  it('lets comments, textContent, similar names, tests and other packages through', () => {
    const r = privacy({
      'packages/core/src/ok.ts':
        '// never el.innerHTML = s; use textContent\nexport const g = (el: HTMLElement, s: string) => { el.textContent = s; el.append(document.createElement("p")); };\n' +
        'export const innerHTMLLength = 1; export const documentWriter = 2;\n',
      'packages/core/test/x.ts': 'el.innerHTML = "<b>";\n',
      'packages/proxy/src/html.ts': 'export const html = (el: any) => { el.innerHTML = ""; };\n',
    });
    expect(r.out).toContain('(H8)');
    expect(r.code).toBe(0);
  });
});

describe('H9 environment reads in the engine', () => {
  const code = (line) => `export const f = () => { ${line} };\n`;
  const bad = {
    'process.env': ['packages/core/src/e1.ts', code('return process.env.SS_ENV;')],
    'process.env with spacing': ['packages/core/src/e2.ts', code('return process . env;')],
    'process bracket access': ['packages/core/src/e3.ts', code("return process['env'];")],
    'import.meta.env': ['packages/core/src/e4.ts', code('return import.meta.env.MODE;')],
    'a nested folder': ['packages/core/src/shell/e5.ts', code('return process.env;')],
  };
  it('refuses each read, once per file', () => {
    const r = privacy(Object.fromEntries(Object.values(bad)));
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /: \d place\(s\) read the environment/);
  });
  it('lets comments, similar names, tests and other packages through', () => {
    const r = privacy({
      'packages/core/src/ok.ts': '// never process.env here\nexport const processEnvName = 1; export const env = { a: 1 }; export const g = () => env.a;\n',
      'packages/core/test/x.ts': 'export const e = process.env.HOME;\n',
      'packages/proxy/src/env.ts': 'export const e = (p: { env: object }) => p.env;\nexport const home = () => process.env.HOME;\n',
    });
    expect(r.out).toContain('(H9)');
    expect(r.code).toBe(0);
  });
});

describe('H11 storage the state table does not list', () => {
  const code = (line) => `export const f = () => { ${line} };\n`;
  const bad = {
    'caches.open': ['packages/core/src/s1.ts', code("return caches.open('x');")],
    'caches.match with spacing': ['packages/core/src/s2.ts', code("return caches . match('x');")],
    CacheStorage: ['packages/core/src/s3.ts', code('const c: CacheStorage | undefined = undefined; return c;')],
    openDatabase: ['packages/core/src/s4.ts', code("return (window as any).openDatabase('d');")],
    cookieStore: ['packages/core/src/s5.ts', code('return (window as any).cookieStore;')],
    'navigator.storage': ['packages/core/src/s6.ts', code('return navigator.storage.persist();')],
    'indexedDB in another file': ['packages/core/src/vault/s7.ts', code('return indexedDB.open("d");')],
    'indexedDB in a profile file that is not the store': ['packages/core/src/profile/s8.ts', code('return indexedDB.open("d");')],
  };
  it('refuses each use, once per file', () => {
    const r = privacy(Object.fromEntries(Object.values(bad)));
    expect(r.code).toBe(1);
    expectEachRefused(r.out, bad, /: \d place\(s\) (?:use a storage the state table does not list|open IndexedDB outside the profile store)/);
  });
  it('lets the profile store open IndexedDB, and a variable called caches, comments and tests through', () => {
    const r = privacy({
      'packages/core/src/profile/store.ts': 'export const open = () => indexedDB.open("shapeshift");\n',
      'packages/core/src/ok.ts': '// caches.open is not used\nexport const caches = new Map<string, number>(); export const g = () => caches.get("a");\n',
      'packages/core/test/x.ts': 'export const c = () => caches.open("x");\n',
    });
    expect(r.out).toContain('(H11)');
    expect(r.code).toBe(0);
  });
});

describe('the guards over this repository', () => {
  it('H5 to H9: no third-party load, no Math.random, no store binding, no HTML sink, no environment read', () => {
    const r = exec('check-hygiene-privacy.mjs', []);
    expect(r.out).not.toMatch(/FAIL/);
    for (const rule of ['H5', 'H6', 'H7', 'H8', 'H9', 'H11']) expect(r.out).toContain(`(${rule})`);
    expect(r.code).toBe(0);
  });
  it('H3: no assistive-technology detection in the engine or in our sites (constraints P-02)', () => {
    const r = exec('check-hygiene.mjs', ['--only', 'h3']);
    expect(r.out).toMatch(/ok .*\(H3\)/);
    expect(r.code).toBe(0);
  });
});

describe('check-hygiene --only', () => {
  it('runs only the named rule and refuses an unknown or a missing one', () => {
    const dir = tree({ 'README.md': 'This site is fully accessible.\n' });
    const h3 = exec('check-hygiene.mjs', ['--root', dir, '--only', 'h3']);
    expect(h3.code).toBe(0);
    expect(h3.out).not.toMatch(/H4/);
    expect(exec('check-hygiene.mjs', ['--root', dir, '--only', 'h4']).code).toBe(1);
    expect(exec('check-hygiene.mjs', ['--root', dir, '--only', 'h9']).out).toMatch(/--only takes/);
    expect(exec('check-hygiene.mjs', ['--root', dir, '--only']).out).toMatch(/--only takes/);
  });
});
