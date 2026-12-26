// tools/models-serve.mjs (gaps T-563): `npm run models:serve` serves a site with its model files from its own origin (D-182). The plan is pure and
// tested here; the download and the server are the two tools it runs, each with its own test (fetch-models.test.mjs, serve-site.test.mjs).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PORT, planServe } from '../models-serve.mjs';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const sites = ['hotel', 'steward', 'taxi'];

describe('models:serve plan', () => {
  it('defaults to the hotel on the default port, with a download', () => {
    expect(planServe([], sites)).toEqual({ site: 'hotel', port: DEFAULT_PORT, offline: false });
  });

  it('takes a site, a port and --offline in any order', () => {
    expect(planServe(['taxi', '--port', '8795'], sites)).toEqual({ site: 'taxi', port: 8795, offline: false });
    expect(planServe(['--offline', '--port', '0', 'steward'], sites)).toEqual({ site: 'steward', port: 0, offline: true });
  });

  it('falls back to the first site when there is no hotel', () => {
    expect(planServe([], ['alpha', 'beta'])).toMatchObject({ site: 'alpha' });
  });

  it('refuses an unknown site, a second site, a bad port and no sites at all, naming the usage', () => {
    for (const argv of [['nowhere'], ['hotel', 'taxi'], ['--port', 'abc'], ['--port', '70000'], ['--port', '-1'], ['--port', '80.5'], ['--port']]) {
      const plan = planServe(argv, sites);
      expect(plan, argv.join(' ')).toHaveProperty('error');
      expect(plan.error).toContain('Usage: npm run models:serve');
    }
    expect(planServe([], [])).toHaveProperty('error');
  });

  it('an accepted plan always names a real site and a legal port (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.constantFrom(...sites, '--offline', '--port', 'x', '8790', '-5', '99999'), fc.string({ maxLength: 6 })), { maxLength: 4 }), (argv) => {
        const plan = planServe(argv, sites);
        if ('error' in plan) return;
        expect(sites).toContain(plan.site);
        expect(Number.isInteger(plan.port) && plan.port >= 0 && plan.port <= 65535).toBe(true);
      }),
    );
  });

  it('the command, as a process, exits 2 with the usage for an unknown site and starts nothing', () => {
    const r = spawnSync(process.execPath, [join(tools, 'models-serve.mjs'), 'nowhere'], { encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Usage: npm run models:serve');
  });

  it('is a root script, runs the lock check before the server, and serves the site, not a mirror', () => {
    expect(JSON.parse(readFileSync(join(tools, '..', 'package.json'), 'utf8')).scripts['models:serve']).toBe('node tools/models-serve.mjs');
    const source = readFileSync(join(tools, 'models-serve.mjs'), 'utf8');
    expect(source.indexOf('fetch-models.mjs')).toBeGreaterThan(0);
    expect(source.indexOf('fetch-models.mjs')).toBeLessThan(source.indexOf("'serve-site.mjs'"));
    expect(source).toContain("'127.0.0.1'".replace(/'/g, '')) ; // documented: the server listens on 127.0.0.1 only
  });
});
