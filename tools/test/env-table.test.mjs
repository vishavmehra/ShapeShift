// The per-environment table (gaps T-601; env.template.md section 5 and 10A): local, preview and production differ in a fixed list of behaviours.
// Layer A always runs and checks each row against the code that decides it; layer B (where docs/ exists) parses the doc table and checks that
// it still says what layer A proves. docs/ is never committed (CLAUDE.md 5.7), so CI runs layer A only.
//   ?ss_fault=      tools/lib/build-env.mjs (the build flag)        ?ss_debug=1 panel   build-env.mjs (its own flag, SS_DEBUG=1)
//   mocks           build-env.mjs refuses SS_MOCK_PROVIDER outside local                 global cap   packages/proxy/src/config.ts
//   cookie Secure   packages/proxy/src/session.ts                   signed plans         deploy.yml `verify` step (T-262)
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENV_NAMES, ENV_VALUES, TEST_SESSION_CAP } from '../../packages/proxy/src/config';
import { setCookieHeader } from '../../packages/proxy/src/session';
import { BuildEnvError, buildEnv } from '../lib/build-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replaceAll('\r\n', '\n');
const ENVS = ['local', 'preview', 'production'];

describe('A. ?ss_fault= is honoured in local and preview, never in production', () => {
  it('the build flag follows the environment, and a production build cannot be made with faults on', () => {
    expect(ENVS.map((SS_ENV) => buildEnv({ SS_ENV }).allowFaults)).toEqual([true, true, false]);
    expect(() => buildEnv({ SS_ENV: 'production', SS_ALLOW_FAULTS: 'true' })).toThrow(BuildEnvError);
  });
});

describe('A. the ?ss_debug=1 panel is in a build only when SS_DEBUG=1 asks, and never in production', () => {
  it('local and preview get it with SS_DEBUG=1; production gets it never, and refuses the variable', () => {
    expect(ENVS.map((SS_ENV) => buildEnv({ SS_ENV }).debug)).toEqual([false, false, false]);
    expect(['local', 'preview'].map((SS_ENV) => buildEnv({ SS_ENV, SS_DEBUG: '1' }).debug)).toEqual([true, true]);
    expect(() => buildEnv({ SS_ENV: 'production', SS_DEBUG: '1' })).toThrow(BuildEnvError);
  });
});

describe('A. the mock provider is a local-only thing', () => {
  it('the build refuses SS_MOCK_PROVIDER=true outside local', () => {
    expect(buildEnv({ SS_ENV: 'local', SS_MOCK_PROVIDER: 'true' }).name).toBe('local');
    for (const SS_ENV of ['preview', 'production']) expect(() => buildEnv({ SS_ENV, SS_MOCK_PROVIDER: 'true' }), SS_ENV).toThrow(BuildEnvError);
  });
});

describe('A. the global daily cap is 100 in local, 200 in preview and 800 in production', () => {
  it('the proxy chooses it from SS_ENV when no variable is set', () => {
    expect(ENV_NAMES).toEqual(ENVS);
    expect(ENVS.map((env) => ENV_VALUES[env].globalDailyCap)).toEqual([100, 200, 800]);
    expect(TEST_SESSION_CAP).toBe(200); // a test session never draws above the preview cap, whatever the environment
  });
});

describe('A. the session cookie is Secure everywhere except plain http on localhost', () => {
  it('the header carries Secure exactly when asked, and the proxy asks unless it is local over http', () => {
    expect(setCookieHeader('t', 60, true)).toContain('Secure; ');
    expect(setCookieHeader('t', 60, false)).not.toContain('Secure');
    expect(read('packages/proxy/src/session.ts')).toContain("const secure = !(cfg.env === 'local' && new URL(req.url).protocol === 'http:');");
  });
});

describe('A. signed plans are required before a deploy, which is how preview and production get them', () => {
  it('deploy.yml runs `verify` over the hotel, fail closed, before the Pages deploy', () => {
    const yml = read('.github/workflows/deploy.yml');
    expect(yml).toContain('node packages/cli/dist/index.js verify "$site"');
    expect(yml.indexOf('index.js verify')).toBeLessThan(yml.indexOf('node deploy/stage.mjs'));
  });
});

// ---- layer B: the doc ----------------------------------------------------------------------------------------------------------------------------
const doc = join(root, 'docs', 'env.template.md');
function rowsAfter(markdown, heading) {
  const lines = markdown.split('\n');
  const at = lines.findIndex((l) => l.trim() === heading);
  if (at < 0) throw new Error(`no heading "${heading}"`);
  const rows = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim().startsWith('|')) rows.push(line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replaceAll('`', '')));
    else if (rows.length > 0) break;
  }
  return Object.fromEntries(rows.slice(2).map(([name, ...cells]) => [name, cells]));
}

describe.skipIf(!existsSync(doc))('B. env.template.md 10A and 5 say what the code does', () => {
  const text = existsSync(doc) ? read('docs/env.template.md') : '';
  it('10A: faults, debug, signed plans, the cap and the cookie', () => {
    const t = rowsAfter(text, '# 10A. Environment differences that change behaviour');
    expect(t['?ss_fault= honoured']).toEqual(['Yes', 'Yes', 'No']);
    expect(t['?ss_debug=1 panel'][2]).toBe('No');
    expect(t['?ss_debug=1 panel'][1]).toMatch(/SS_DEBUG/);
    expect(t['Signed plans required']).toEqual(['No (live audit ok)', 'Yes', 'Yes']);
    expect(t['Global cap']).toEqual(ENVS.map((env) => String(ENV_VALUES[env].globalDailyCap)));
    expect(t['Cookie Secure flag'][0]).toMatch(/^Off on http localhost/);
    expect(t['Cookie Secure flag'].slice(1)).toEqual(['On', 'On']);
  });
  it('5: SS_ENV and the fault variable per environment', () => {
    const t = rowsAfter(text, '# 5. Setting variables per environment');
    expect(t['SS_ENV']).toEqual(ENVS);
    expect(t['SS_ALLOW_FAULTS'][0]).toBe('true');
    expect(t['SS_ALLOW_FAULTS'][1]).toBe('true');
    expect(t['SS_ALLOW_FAULTS'][2]).toMatch(/^false/);
    expect(t['SS_GLOBAL_DAILY_CAP']).toEqual(ENVS.map((env) => String(ENV_VALUES[env].globalDailyCap)));
  });
});
