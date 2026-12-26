// The two build scripts behind `npm run sites:build`: the core bundle and the site step's gate.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (script, env = {}) => {
  const r = spawnSync(process.execPath, [join(root, 'tools', script)], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('build-core', () => {
  it('writes shapeshift.js and shapeshift.css with every @import inlined, and reports both', () => {
    const r = run('build-core.mjs');
    expect(r.code).toBe(0);
    const dist = join(root, 'packages/core/dist');
    expect(existsSync(join(dist, 'shapeshift.js'))).toBe(true);
    const css = readFileSync(join(dist, 'shapeshift.css'), 'utf8');
    expect(css).not.toMatch(/@import/);
    expect(css).toMatch(/--ss-target-px|--ss-/); // the token sheet is in there
    expect(r.out).toMatch(/shapeshift\.js[\s\S]*shapeshift\.css/);
    // 120 s, not vitest's 5 s: this runs the real esbuild bundle of packages/core, which takes about 15 s when other agents
    // or the three-engine suites are using the machine (the voice and head chunks are built in the same step).
  }, 120_000);
});

describe('sites-build', () => {
  it('refuses a clone that is not the pinned commit, before building or copying anything', () => {
    const empty = mkdtempSync(join(tmpdir(), 'ss-no-clone-'));
    scratch.push(empty);
    const r = run('sites-build.mjs', { AGENTIC_WEB_CLONE: empty });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/not a checkout of the pinned commit/);
    expect(r.out).not.toMatch(/shapeshift\.js\s+\d/); // no size report: it stopped before the bundle
  });
});

describe('check-no-eval', () => {
  const check = (...texts) => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-eval-'));
    scratch.push(dir);
    const files = texts.map((text, i) => {
      const file = join(dir, `f${i}.js`);
      writeFileSync(file, text);
      return file;
    });
    const r = spawnSync(process.execPath, [join(root, 'tools/check-no-eval.mjs'), ...files], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('passes code that merely looks similar', () => {
    const r = check('const a=retrieval(1),b=medieval(2),c=x.toFunction(3),d=isFunction(4),e=typeof Function;');
    expect(r.code).toBe(0);
  });
  it.each([
    ['new Function', 'let p=new Function("a","return a")(1);'],
    ['new Function split over lines', 'let p=new\n  Function("return 1");'],
    ['a bare Function call', 'const f=Function("return this")();'],
    ['eval', 'eval("1+1");'],
    ['eval with a space', 'x=eval ("1");'],
    ['indirect eval', '(0,eval)("1");'],
  ])('fails on %s, and names where', (_name, code) => {
    const r = check(`var ok=1;${code}`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL .*1 place/);
  });
  it('fails when any one of several files has it, and when a file is missing', () => {
    expect(check('ok=1', 'eval("x")').code).toBe(1);
    const r = spawnSync(process.execPath, [join(root, 'tools/check-no-eval.mjs'), join(tmpdir(), 'ss-does-not-exist.js')], { encoding: 'utf8' });
    expect(r.status).toBe(1);
  });
});

describe('sites-build engine files', () => {
  const clone = process.env.AGENTIC_WEB_CLONE ?? join(root, '.cache/agentic-web');
  const cloneThere = existsSync(join(clone, 'skills/agentify-website/scripts/build_network.mjs'));
  // Needs the pinned clone (CI and a normal checkout have it; `bash tools/fetch-upstream.sh <dir>`).
  it.skipIf(!cloneThere)(
    'copies the bundle, the axe file, the catalog schema and the copy table into every site, byte for byte',
    () => {
      const sites = mkdtempSync(join(tmpdir(), 'ss-sites-'));
      scratch.push(sites);
      for (const name of ['alpha', 'beta']) {
        mkdirSync(join(sites, name));
        writeFileSync(join(sites, name, 'agent-manifest.json'), '{}');
      }
      const r = run('sites-build.mjs', { SHAPESHIFT_SITES_DIR: sites });
      expect(r.out).toMatch(/engine\s+sites\/alpha\/shapeshift\/.*catalog\.schema\.json.*en\.json/);
      expect(r.code).toBe(0);
      for (const name of ['alpha', 'beta']) {
        const out = join(sites, name, 'shapeshift');
        for (const file of ['shapeshift.js', 'shapeshift.css', 'audit-axe.js']) expect(existsSync(join(out, file)), `${name}/${file}`).toBe(true);
        expect(readFileSync(join(out, 'catalog.schema.json'))).toEqual(readFileSync(join(root, 'packages/core/schemas/catalog.schema.json')));
        expect(readFileSync(join(out, 'en.json'))).toEqual(readFileSync(join(root, 'packages/core/src/copy/en.json')));
        expect(readFileSync(join(out, 'hi.json'))).toEqual(readFileSync(join(root, 'packages/core/src/copy/hi.json')));
      }
    },
    120_000,
  );
});
