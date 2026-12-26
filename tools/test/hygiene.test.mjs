// tools/check-hygiene.mjs (H1 to H4), each rule with a passing and a failing case in a throwaway git
// repository: tracked secret files, tracked Markdown and internal paths, AT-detection code, and the
// words "compliant", "certified" and "fully accessible".
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/**
 * A git repository holding the files of `tracked` (added to the index) and `untracked` (left out of it),
 * on top of a clean base: a README, one engine file, one site page.
 */
function repo({ tracked = {}, untracked = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-hygiene-'));
  scratch.push(dir);
  git(dir, 'init', '-q');
  const base = {
    'README.md': '# SHAPESHIFT\nWe publish measured results.\n',
    'packages/core/src/a.ts': 'export const a = 1;\n',
    'sites/hotel/index.html': '<h1>Hotel</h1>\n',
  };
  const put = (files, add) => {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
      if (add) git(dir, 'add', '-f', '--', rel);
    }
  };
  put({ ...base, ...tracked }, true);
  put(untracked, false);
  return dir;
}
const run = (dir) => {
  const r = spawnSync(process.execPath, [join(tools, 'check-hygiene.mjs'), '--root', dir], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const withFile = (files) => run(repo({ tracked: files }));

describe('check-hygiene: a clean repository', () => {
  it('passes all four checks', () => {
    const r = run(repo());
    expect(r.out).toMatch(/H1, H2/);
    expect(r.out).toMatch(/\(H3\)/);
    expect(r.out).toMatch(/\(H4\)/);
    expect(r.code).toBe(0);
  });
  it('fails, not passes, outside a git repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-hygiene-'));
    scratch.push(dir);
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/cannot list tracked files/);
  });
});

describe('H1 tracked secret files', () => {
  const bad = ['.dev.vars', '.dev.vars.production', '.env', '.env.local', 'packages/proxy/.dev.vars', 'keys/server.pem', 'a/b/ci.KEY', 'signing.key', 'signing.key.b64', 'signing/ci.key'];
  it('refuses every secret file name, once each, and never prints what is inside', () => {
    const r = withFile(Object.fromEntries(bad.map((name) => [name, 'CANARY-NOT-A-REAL-SECRET-0123456789\n'])));
    expect(r.code).toBe(1);
    for (const name of bad) expect(r.out, name).toContain(`FAIL ${name}: tracked secret file`);
    expect(r.out).not.toContain('CANARY-NOT-A-REAL-SECRET');
  });
  it('allows the .example files', () => {
    expect(withFile({ '.env.example': 'A=\n', 'packages/proxy/.dev.vars.example': 'B=\n', 'keys/public.key.json': '{}\n' }).code).toBe(0);
  });
  it('ignores a secret file that git does not track', () => {
    expect(run(repo({ untracked: { '.dev.vars': 'X=1\n', 'a.pem': 'x\n' } })).code).toBe(0);
  });
});

describe('H2 tracked Markdown and internal paths', () => {
  const bad = ['NOTES.md', 'docs/guide.md', 'packages/core/README.md', 'sub/README.md', 'x/CHANGES.markdown', 'CLAUDE.md', 'docs/diagram.txt', 'scratchpad/a.txt', 'packages/x/scratchpad/b.txt', '.claude/agents/x.txt'];
  it('refuses every Markdown file but the root README.md and every internal path', () => {
    const r = withFile(Object.fromEntries(bad.map((name) => [name, 'x\n'])));
    expect(r.code).toBe(1);
    for (const name of bad) expect(r.out, name).toContain(`FAIL ${name}:`);
    expect(r.out).not.toContain('FAIL README.md');
  });
  it('allows the root README.md and LICENSE', () => {
    expect(withFile({ LICENSE: 'MIT\n', 'sites/hotel/runtime/LICENSE.txt': 'Apache\n' }).code).toBe(0);
  });
});

describe('H3 assistive-technology detection', () => {
  const bad = {
    'navigator.userAgent': 'const ua = navigator.userAgent;\n',
    'navigator.userAgentData': 'const ua = navigator . userAgentData;\n',
    'navigator.plugins': 'const p = navigator.plugins.length;\n',
    '-ms-high-contrast': "const q = matchMedia('(-ms-high-contrast: active)');\n",
    'NVDA name in code': "const at = 'NVDA';\n",
    'VoiceOver name in code': "if (ua.includes('voiceover')) mode = 'lean';\n",
    detectScreenReader: 'export const x = detectScreenReader();\n',
    detectAT: 'const x = detectAT();\n',
    detectAssistiveTechnology: 'const x = detectAssistiveTechnology();\n',
    isScreenReaderActive: 'if (isScreenReaderActive) lean();\n',
    screenReaderEnabled: 'const screenReaderEnabled = false;\n',
    assistiveTechDetected: 'let assistiveTechDetected = 0;\n',
  };
  const names = Object.keys(bad);
  it('refuses each pattern in the engine, naming the file and line', () => {
    const r = withFile(Object.fromEntries(names.map((n, i) => [`packages/core/src/bad-${i}.ts`, bad[n]])));
    expect(r.code).toBe(1);
    names.forEach((n, i) => expect(r.out, n).toMatch(new RegExp(`packages[\\\\/]core[\\\\/]src[\\\\/]bad-${i}\\.ts:1:`)));
    expect(r.out).toMatch(/P-02/);
  });
  it('refuses it in site code too', () => {
    const r = withFile({ 'sites/hotel/js/app.js': 'const x = navigator.userAgent;\n' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/app\.js:1:/);
  });
  it('passes comments, the chosen preset, and a user setting read in CSS terms', () => {
    const r = withFile({
      'packages/core/src/x.ts': [
        '// VERIFY IN NVDA / JAWS / VOICEOVER: a digit pressed in forms mode',
        '/** reads the group (NVDA and VoiceOver differ) */',
        "const preset = 'screen-reader';",
        'function structure(isScreenReader: boolean) { return isScreenReader; }',
        "const motion = matchMedia('(prefers-reduced-motion: reduce)').matches;",
        "const colours = matchMedia('(forced-colors: active)').matches;",
        'const detected = 0; const isScreenReaderLike = 1;',
      ].join('\n'),
    });
    expect(r.out).toMatch(/\(H3\)/);
    expect(r.code).toBe(0);
  });
  it('skips the vendored runtime, the generated engine copy and tests', () => {
    const r = withFile({
      'sites/hotel/runtime/engine.js': 'const ua = navigator.userAgent;\n',
      'sites/hotel/shapeshift/shapeshift.js': 'const ua = navigator.userAgent;\n',
      'sites/hotel/test/a.test.mjs': "const x = 'NVDA';\n",
    });
    expect(r.code).toBe(0);
  });
  it('fails when the folder it must scan is missing', () => {
    const dir = repo();
    rmSync(join(dir, 'packages'), { recursive: true });
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/does not exist/);
  });
});

describe('H4 claim wording', () => {
  const bad = ['WCAG 2.2 AA compliant', 'Fully accessible to everyone', 'Certified by an auditor', 'non-compliant is not a claim we make', 'We are certified.'];
  it('refuses each claim in README.md, naming the line', () => {
    const r = withFile({ 'README.md': `# SHAPESHIFT\n${bad.join('\n')}\n` });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/D-14/);
    bad.forEach((_, i) => expect(r.out, bad[i]).toMatch(new RegExp(`README\\.md:${i + 2}:`)));
  });
  it('refuses a claim in site HTML', () => {
    const r = withFile({ 'sites/hotel/rooms.html': '<p>This page is fully accessible.</p>\n' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/rooms\.html:1:/);
  });
  it('passes a quoted mention and honest wording', () => {
    const r = withFile({
      'README.md': '# SHAPESHIFT\nSHAPESHIFT does not make a site "compliant". We publish measured results.\nThe word \u201ccertified\u201d is not ours.\nCompliance is not claimed.\n',
    });
    expect(r.out).toMatch(/\(H4\)/);
    expect(r.code).toBe(0);
  });
  it('refuses a deprecated glossary term in README.md, an own site page and a copy table (T-533)', () => {
    const r = withFile({
      'README.md': '# SHAPESHIFT\nTurn on accessibility mode.\n',
      'sites/hotel/agent-manifest.json': '{}\n',
      'sites/hotel/rooms.html': '<p>Manage my reservation</p>\n',
      'sites/hotel/copy/en.json': '{ "a": "An AI-generated UI for the disabled user profile" }\n',
      'packages/core/src/copy/en.json': '{ "b": "Your reservations" }\n',
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/README\.md:2:\d+ accessibility mode/);
    expect(r.out).toMatch(/rooms\.html:1:\d+ reservation/);
    expect(r.out).toMatch(/copy[\\/]en\.json:1:\d+ AI-generated UI/);
    expect(r.out).toMatch(/copy[\\/]en\.json:1:\d+ disabled user profile/);
    expect(r.out).toMatch(/core[\\/]src[\\/]copy[\\/]en\.json:1:\d+ reservation/);
  });
  it('passes a quoted mention, a folder that is not one of our sites, and the site "booking" wording', () => {
    const r = withFile({
      'README.md': '# SHAPESHIFT\nWe never say "accessibility mode" or \u201creservation\u201d.\n',
      'sites/hotel/agent-manifest.json': '{}\n',
      'sites/hotel/rooms.html': '<p>Manage my booking</p>\n',
      'sites/examples/tours/index.html': '<p>Manage reservation</p>\n',
    });
    expect(r.out).toMatch(/no deprecated glossary term.*\(H4\)/);
    expect(r.code).toBe(0);
  });
  it('a deprecated term that ends a copy value is caught, and a mention written inside a value is not (fix round 1: the value\'s own quote is not a mention quote)', () => {
    const caught = withFile({ 'sites/hotel/agent-manifest.json': '{}\n', 'sites/hotel/copy/en.json': '{ "a": "Manage reservation", "b": "the disabled user profile" }\n' });
    expect(caught.code).toBe(1);
    expect(caught.out).toMatch(/copy[\\/]en\.json:1:\d+ reservation/);
    expect(caught.out).toMatch(/copy[\\/]en\.json:1:\d+ disabled user profile/);
    const quoted = withFile({ 'sites/hotel/agent-manifest.json': '{}\n', 'sites/hotel/copy/en.json': '{ "a": "We never say \\"reservation\\" or \\"accessibility mode\\"." }\n' });
    expect(quoted.out).toMatch(/no deprecated glossary term.*\(H4\)/);
    expect(quoted.code).toBe(0);
  });
  it('does not read the vendored runtime or the engine copy', () => {
    expect(withFile({ 'sites/hotel/runtime/x.html': 'compliant\n', 'sites/hotel/shapeshift/y.html': 'certified\n' }).code).toBe(0);
  });
  it('fails when README.md is missing', () => {
    const dir = repo();
    rmSync(join(dir, 'README.md'));
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/README\.md: does not exist/);
  });
});
