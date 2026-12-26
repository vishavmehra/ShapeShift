// tools/check-headers.mjs (H10; gaps T-567, T-576, T-597): the Cloudflare Pages limits, the standard headers, one value
// per header in a rule, and no cross-origin isolation. One throwaway tree holds one site per bad case (one process
// start for the group: they are slow on a busy machine); the real-tree case runs the guard over this repository.
// How Cloudflare matches a rule on a live URL is not tested here (VERIFY IN CLOUDFLARE in each _headers file).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const STANDARD = [
  '  Content-Security-Policy: default-src \'self\'',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: camera=(self)',
  '  X-Content-Type-Options: nosniff',
];
const rule = (path, lines = STANDARD) => [path, ...lines].join('\n');
const headers = (...rules) => `# Comments are ignored, even one that names Cross-Origin-Opener-Policy.\n${rules.join('\n')}\n`;

/** A tree with one site per entry of `sites` ({ name: _headers text, or null for a site with no file }). */
function tree(sites, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-headers-'));
  scratch.push(dir);
  const files = { ...extra };
  for (const [name, text] of Object.entries(sites)) {
    files[`sites/${name}/agent-manifest.json`] = '{}\n';
    if (text !== null) files[`sites/${name}/_headers`] = text;
  }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const run = (args) => {
  const r = spawnSync(process.execPath, [join(tools, 'check-headers.mjs'), ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const failFor = (out, site) => out.split('\n').filter((l) => l.startsWith('FAIL ') && l.includes(`sites/${site}/_headers`));

describe('H10 _headers files', () => {
  const many = (n) => headers(...Array.from({ length: n }, (_, i) => rule(`/page${i}`)));
  const sites = {
    good: headers(rule('/'), rule('/room*')),
    'at-limit': many(100),
    'over-limit': many(101),
    'long-line': headers(rule('/', [...STANDARD, `  X-Long: ${'a'.repeat(2000)}`])),
    'no-csp': headers(rule('/', STANDARD.filter((l) => !/Content-Security/.test(l)))),
    'no-nosniff': headers(rule('/', STANDARD.filter((l) => !/nosniff/.test(l)))),
    twice: headers(rule('/', [...STANDARD, "  Content-Security-Policy: script-src 'self'"])),
    'twice-other-rule-ok': headers(rule('/a'), rule('/b')),
    coop: headers(rule('/', [...STANDARD, '  Cross-Origin-Opener-Policy: same-origin'])),
    coep: headers(rule('/', [...STANDARD, '  cross-origin-embedder-policy: require-corp'])),
    'no-file': null,
  };
  const out = run(['--root', tree(sites)]);
  const lines = (site) => failFor(out.out, site);

  it('accepts a file within the limits, at 100 rules, with a comment that names a header', () => {
    expect(lines('good')).toEqual([]);
    expect(lines('at-limit')).toEqual([]);
    expect(lines('twice-other-rule-ok')).toEqual([]);
  });
  it('refuses 101 rules and a line over 2000 characters', () => {
    expect(lines('over-limit').join('\n')).toMatch(/101 rules.*\(H10a\)/);
    expect(lines('long-line').join('\n')).toMatch(/:\d+: 2\d{3} characters.*\(H10a\)/);
  });
  it('refuses a file without Content-Security-Policy or X-Content-Type-Options', () => {
    expect(lines('no-csp').join('\n')).toMatch(/no content-security-policy header is set \(H10b\)/);
    expect(lines('no-nosniff').join('\n')).toMatch(/no x-content-type-options header is set \(H10b\)/);
  });
  it('refuses a rule that sets one header twice', () => {
    expect(lines('twice').join('\n')).toMatch(/sets content-security-policy twice \(H10c\)/);
  });
  it('refuses cross-origin isolation headers, in any letter case', () => {
    expect(lines('coop').join('\n')).toMatch(/cross-origin isolation header \(H10d\)/);
    expect(lines('coep').join('\n')).toMatch(/cross-origin isolation header \(H10d\)/);
  });
  it('refuses a site with no _headers file, and exits 1 when anything failed', () => {
    expect(lines('no-file').join('\n')).toMatch(/this site has no _headers file/);
    expect(out.code).toBe(1);
  });
});

describe('H10 isolation outside _headers', () => {
  it('refuses a proxy function and the dev server that set COOP or COEP, but not a comment about them', () => {
    const r = run([
      '--root',
      tree(
        { good: headers(rule('/')) },
        {
          'packages/proxy/functions/llm/v1/iso.js': "export const h = { 'Cross-Origin-Opener-Policy': 'same-origin' };\n",
          'packages/proxy/src/note.ts': '// no Cross-Origin-Embedder-Policy here\nexport const n = 1;\n',
          'tools/serve-site.mjs': "res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');\n",
        },
      ),
    ]);
    expect(r.code).toBe(1);
    const fails = r.out.split('\n').filter((l) => l.startsWith('FAIL '));
    expect(fails.some((l) => l.includes('packages/proxy/functions/llm/v1/iso.js:1:'))).toBe(true);
    expect(fails.some((l) => l.includes('tools/serve-site.mjs:1:'))).toBe(true);
    expect(fails.some((l) => l.includes('note.ts'))).toBe(false);
  });
  it('fails when no site is found, so a wrong --root cannot pass', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-headers-empty-'));
    scratch.push(dir);
    const r = run(['--root', dir]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no site found under sites\//);
  });
});

describe('H10 over this repository', () => {
  it('every site header file is within the limits, sets the standard headers and has no isolation (T-567, T-597)', () => {
    const r = run([]);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.out).toMatch(/ok .*\(H10\)/);
    expect(r.code).toBe(0);
  });
});
