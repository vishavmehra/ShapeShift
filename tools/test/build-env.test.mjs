// tools/lib/build-env.mjs: the build assertion that keeps fault injection and the debug panel out of a production build
// (env.template.md section 5 and 10A, security.md AC-06; gaps T-441, T-445, T-466, T-471).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BuildEnvError, buildEnv } from '../lib/build-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bad = (env) => {
  try {
    buildEnv(env);
  } catch (error) {
    expect(error).toBeInstanceOf(BuildEnvError);
    return error.message;
  }
  throw new Error(`expected buildEnv to refuse ${JSON.stringify(env)}`);
};

describe('buildEnv: defaults', () => {
  it('is local, with faults allowed, when nothing is set (and an empty value counts as unset)', () => {
    expect(buildEnv({})).toEqual({ name: 'local', allowFaults: true, debug: false, define: { __SS_ALLOW_FAULTS__: 'true', __SS_DEBUG__: 'false' } });
    expect(buildEnv({ SS_ENV: '', SS_ALLOW_FAULTS: '', SS_DEBUG: '' }).name).toBe('local');
  });
  it('allows faults in preview and not in production, by default', () => {
    expect(buildEnv({ SS_ENV: 'preview' }).allowFaults).toBe(true);
    expect(buildEnv({ SS_ENV: 'production' })).toEqual({ name: 'production', allowFaults: false, debug: false, define: { __SS_ALLOW_FAULTS__: 'false', __SS_DEBUG__: 'false' } });
  });
  it('lets any environment turn faults off, and production say so out loud', () => {
    for (const SS_ENV of ['local', 'preview', 'production']) expect(buildEnv({ SS_ENV, SS_ALLOW_FAULTS: 'false' }).define.__SS_ALLOW_FAULTS__).toBe('false');
    expect(buildEnv({ SS_ENV: 'local', SS_ALLOW_FAULTS: 'true', SS_MOCK_PROVIDER: 'true', SS_DEBUG: '1' }).name).toBe('local');
    expect(buildEnv({ SS_ENV: 'preview', SS_DEBUG: 'true', SS_MOCK_PROVIDER: 'false' }).name).toBe('preview');
  });
});

describe('buildEnv: the debug panel is its own switch (__SS_DEBUG__, env.template.md 10A)', () => {
  it('is out of every build that does not ask, even where faults are allowed (a preview build has no panel by default)', () => {
    for (const SS_ENV of ['local', 'preview', 'production']) expect(buildEnv({ SS_ENV }).define.__SS_DEBUG__, SS_ENV).toBe('false');
    expect(buildEnv({ SS_ENV: 'preview' })).toMatchObject({ allowFaults: true, debug: false });
  });
  it('is in a local or preview build that sets SS_DEBUG=1, and only for exactly 1', () => {
    for (const SS_ENV of ['local', 'preview']) expect(buildEnv({ SS_ENV, SS_DEBUG: '1' }).define.__SS_DEBUG__, SS_ENV).toBe('true');
    for (const SS_DEBUG of ['true', '0', 'yes', '11', ' 1', '']) expect(buildEnv({ SS_ENV: 'preview', SS_DEBUG }).define.__SS_DEBUG__, SS_DEBUG).toBe('false');
  });
  it('is independent of the fault switch: debug without faults, faults without debug', () => {
    expect(buildEnv({ SS_ENV: 'preview', SS_ALLOW_FAULTS: 'false', SS_DEBUG: '1' })).toMatchObject({ allowFaults: false, debug: true });
    expect(buildEnv({ SS_ENV: 'preview', SS_ALLOW_FAULTS: 'true' })).toMatchObject({ allowFaults: true, debug: false });
  });
  it('can never be true in production: SS_DEBUG=1 there stops the build', () => {
    expect(bad({ SS_ENV: 'production', SS_DEBUG: '1' })).toMatch(/SS_DEBUG must be unset/);
  });
});

describe('buildEnv: what a production build refuses', () => {
  it('SS_ALLOW_FAULTS=true', () => {
    expect(bad({ SS_ENV: 'production', SS_ALLOW_FAULTS: 'true' })).toMatch(/SS_ALLOW_FAULTS=true is not allowed when SS_ENV=production/);
  });
  it('any SS_DEBUG, without printing it', () => {
    for (const value of ['1', 'true', 'false', '0', 'anything-secret-looking-0123']) {
      const message = bad({ SS_ENV: 'production', SS_DEBUG: value });
      expect(message).toMatch(/SS_DEBUG must be unset/);
      expect(message).not.toContain(value);
    }
  });
  it('an unknown environment name, even a near miss', () => {
    for (const SS_ENV of ['prod', 'Production', 'staging', ' production', 'production ']) expect(bad({ SS_ENV }), SS_ENV).toMatch(/SS_ENV must be one of/);
  });
  it('a fault flag that is neither true nor false', () => {
    for (const SS_ALLOW_FAULTS of ['1', 'yes', 'TRUE', 'True']) expect(bad({ SS_ENV: 'local', SS_ALLOW_FAULTS }), SS_ALLOW_FAULTS).toMatch(/must be true or false/);
  });
  it('the mock provider anywhere but local', () => {
    for (const SS_ENV of ['preview', 'production']) expect(bad({ SS_ENV, SS_MOCK_PROVIDER: 'true' })).toMatch(/SS_MOCK_PROVIDER=true is allowed only when SS_ENV=local/);
  });
});

describe('buildEnv: for any environment at all', () => {
  const text = fc.oneof(fc.constant(undefined), fc.constantFrom('', 'true', 'false', '1', '0', 'TRUE'), fc.string({ maxLength: 12 }));
  const envs = fc.record(
    { SS_ENV: fc.oneof(fc.constantFrom('local', 'preview', 'production', 'prod', ''), fc.string({ maxLength: 12 })), SS_ALLOW_FAULTS: text, SS_DEBUG: text, SS_MOCK_PROVIDER: text },
    { requiredKeys: [] },
  );
  it('a production build never comes out with faults allowed, and the define always matches the flag', () => {
    fc.assert(
      fc.property(envs, (env) => {
        let out;
        try {
          out = buildEnv(env);
        } catch (error) {
          return error instanceof BuildEnvError; // refusing is always allowed; any other error is a bug
        }
        if (out.name === 'production') expect(out.allowFaults).toBe(false);
        expect(out.define.__SS_ALLOW_FAULTS__).toBe(String(out.allowFaults));
        expect(out.define.__SS_DEBUG__).toBe(String(out.debug));
        if (out.name === 'production') expect(out.debug).toBe(false);
        if (out.debug) expect(env.SS_DEBUG).toBe('1');
        return true;
      }),
      { numRuns: 500 },
    );
  });
  it('the check can fail: a production environment with faults on is always refused', () => {
    fc.assert(
      fc.property(fc.record({ SS_DEBUG: text, SS_MOCK_PROVIDER: text }, { requiredKeys: [] }), (more) => {
        expect(() => buildEnv({ ...more, SS_ENV: 'production', SS_ALLOW_FAULTS: 'true' })).toThrow(BuildEnvError);
      }),
    );
  });
});

describe('the flag in the bundle', () => {
  // The reading code a shell would use (see the comment at the top of tools/lib/build-env.mjs).
  const code = 'const FAULTS = typeof __SS_ALLOW_FAULTS__ === "boolean" && __SS_ALLOW_FAULTS__;\nif (FAULTS) console.log("FAULT-BRANCH-MARKER");\n';
  const run = (js) => {
    const lines = [];
    new Function('console', js)({ log: (m) => lines.push(m) });
    return lines;
  };
  it('a production build folds the fault branch away: the marker is not in the output', async () => {
    const out = await transform(code, { minify: true, define: buildEnv({ SS_ENV: 'production' }).define });
    expect(out.code).not.toContain('FAULT-BRANCH-MARKER');
  });
  it('a local build keeps it and it runs', async () => {
    const out = await transform(code, { minify: true, define: buildEnv({ SS_ENV: 'local' }).define });
    expect(out.code).toContain('FAULT-BRANCH-MARKER');
    expect(run(out.code)).toEqual(['FAULT-BRANCH-MARKER']);
  });
  it('the debug branch folds away unless SS_DEBUG=1 asked for it, whatever the fault flag says', async () => {
    const debugCode = 'const DEBUG = typeof __SS_DEBUG__ === "boolean" && __SS_DEBUG__;\nif (DEBUG) console.log("DEBUG-BRANCH-MARKER");\n';
    for (const env of [{ SS_ENV: 'production' }, { SS_ENV: 'preview' }, { SS_ENV: 'local' }]) {
      const out = await transform(debugCode, { minify: true, define: buildEnv(env).define });
      expect(out.code, JSON.stringify(env)).not.toContain('DEBUG-BRANCH-MARKER');
    }
    const on = await transform(debugCode, { minify: true, define: buildEnv({ SS_ENV: 'preview', SS_DEBUG: '1' }).define });
    expect(on.code).toContain('DEBUG-BRANCH-MARKER');
    expect(run(on.code)).toEqual(['DEBUG-BRANCH-MARKER']);
  });
  it('code built with no define at all (a test, a tool) allows nothing', async () => {
    const out = await transform(code, { minify: true });
    expect(run(out.code)).toEqual([]);
  });
});

describe('tools/build-core.mjs', () => {
  const build = (env) => {
    const r = spawnSync(process.execPath, [join(root, 'tools', 'build-core.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  it('stops a production build with faults or debug on, before it writes or deletes anything', () => {
    for (const env of [{ SS_ENV: 'production', SS_ALLOW_FAULTS: 'true' }, { SS_ENV: 'production', SS_DEBUG: '1' }, { SS_ENV: 'prod' }]) {
      const r = build(env);
      expect(r.code, JSON.stringify(env)).toBe(1);
      expect(r.out).toMatch(/FAIL build environment: /);
      expect(r.out).not.toMatch(/budget \(gzip\)|build environment: (local|preview|production),/);
    }
  });
  it('asks buildEnv before it deletes dist, and passes the define to the bundle build', () => {
    const src = readFileSync(join(root, 'tools', 'build-core.mjs'), 'utf8');
    expect(src.indexOf('buildEnv()')).toBeGreaterThan(0);
    expect(src.indexOf('buildEnv()')).toBeLessThan(src.indexOf('rmSync(dist'));
    // The define is the build environment's, merged with the public constants (tools/lib/build-public.mjs, T-280), and both are read before dist is deleted.
    expect(src.indexOf('publicDefines(env.name)')).toBeLessThan(src.indexOf('rmSync(dist'));
    expect(src).toMatch(/build\(\{ \.\.\.shared, define: \{ \.\.\.env\.define, \.\.\.publics \}, entryPoints: \[join\(core, 'src\/index\.ts'\)\]/);
  });
  it('is the production build that deploy.yml runs: SS_ENV=production at the job level', () => {
    const deploy = readFileSync(join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');
    expect(deploy).toMatch(/^ {4}env:\n(?: {6}.*\n)*? {6}SS_ENV: production$/m);
    expect(deploy).not.toMatch(/^\s*SS_(ALLOW_FAULTS|DEBUG):/m); // the build default (faults off) is the only setting
  });
});
