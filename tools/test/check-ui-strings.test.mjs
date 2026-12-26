// tools/check-ui-strings.mjs (gap T-602): a written-out string handed to something a visitor reads fails; a copy key lookup, an empty string and a symbol pass.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { filesIn, scan } from '../check-ui-strings.mjs';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tree = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-ui-'));
  scratch.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
};
const run = (root) => spawnSync(process.execPath, [join(tools, 'check-ui-strings.mjs'), '--root', root], { encoding: 'utf8' });

describe('scan: the sinks that put words on a page', () => {
  it.each([
    ["el.textContent = 'Book now';", 'property'],
    ['el.title = "Close the dialog";', 'property'],
    ["el.innerText = `Hello ${name}`;", 'property'],
    ["x.setAttribute('aria-label', `Open menu`);", 'setAttribute'],
    ["document.createTextNode('Hello there');", 'createTextNode'],
    ["box.append('More details');", 'insert'],
    ["window.alert('Sorry');", 'dialog'],
    ["confirm('Are you sure?');", 'dialog'],
  ])('flags %s', (source, sink) => {
    const found = scan(source);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 1, sink });
  });

  it.each([
    "el.textContent = '';",
    "el.textContent = copyText('field.error.prefix');",
    'status.textContent = `${site.t("prefs.saved")} ${describe(site)}`;',
    'el.textContent = `${n} / ${m}`;',
    "el.textContent = '·';",
    "el.setAttribute('aria-label', label);",
    "el.setAttribute('data-note', 'Not a visible attribute');",
    "d.prompt('input.voice.refused', []);",
    "this.title.textContent = '';",
    "// el.textContent = 'In a comment';",
    "/* el.title = 'In a block comment'; */",
    "el.textContent = 'Fine'; // ui-string-ok: a diagnostic label that never reaches a visitor",
  ])('lets through %s', (source) => {
    expect(scan(source)).toEqual([]);
  });

  it('an exception needs its reason; a bare marker does not count', () => {
    expect(scan("el.textContent = 'Fine'; // ui-string-ok:")).toHaveLength(1);
  });

  it('reports the line of each hit and keeps the text short', () => {
    const found = scan(`const a = 1;\n\nel.title = '${'word '.repeat(30)}';\nel.alt = 'ok go';\n`);
    expect(found.map((f) => f.line)).toEqual([3, 4]);
    expect(found[0].text.length).toBeLessThanOrEqual(40);
  });
});

describe('the command', () => {
  it('fails a tree with a hard-coded word, naming file and line, and passes one without', () => {
    const bad = run(tree({ 'packages/core/src/a.ts': "export const x = 1;\ndocument.title = 'Welcome';\n" }));
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('packages/core/src/a.ts:2 property "Welcome"');
    const site = run(tree({ 'sites/hotel/js/a.js': 'el.textContent = "Rooms";\n' }));
    expect(site.status).toBe(1);
    expect(site.stderr).toContain('sites/hotel/js/a.js:1');
    expect(run(tree({ 'packages/core/src/ok.ts': "el.textContent = copyText('a.b');\n" })).status).toBe(0);
  });

  it('leaves tests, the engine copy in a site and generated files alone, and fails when it finds nothing to read', () => {
    const quiet = tree({
      'packages/core/src/ok.ts': 'export {};\n',
      'packages/core/test/t.test.ts': "el.textContent = 'In a test';\n",
      'sites/hotel/shapeshift/shapeshift.js': "el.textContent = 'Bundled';\n",
      'sites/hotel/runtime/ui.js': "el.textContent = 'Vendored';\n",
      'packages/core/src/compile/generated/v.ts': "el.textContent = 'Generated';\n",
    });
    expect(run(quiet).status).toBe(0);
    expect(run(tree({ 'README.txt': 'nothing' })).status).toBe(1);
  });

  it('the real engine and site sources are clean (an exception is a `ui-string-ok:` line, not a baseline)', () => {
    const root = join(tools, '..');
    const files = filesIn(root);
    expect(files.length).toBeGreaterThan(300);
    const hits = files.flatMap((f) => scan(readFileSync(f, 'utf8')).map((h) => `${f}:${h.line}`));
    expect(hits).toEqual([]);
  });

  it('is a root script and not part of npm run check', () => {
    const scripts = JSON.parse(readFileSync(join(tools, '..', 'package.json'), 'utf8')).scripts;
    expect(scripts['check:ui-strings']).toBe('node tools/check-ui-strings.mjs');
    expect(scripts.check).not.toContain('ui-strings');
  });
});
