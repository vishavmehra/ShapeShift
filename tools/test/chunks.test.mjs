// The chunks of the browser build (gaps T-604; dependencies.md 12B). What the docs call voice.js, head.js and onboarding.js are, in the code:
//   shapeshift.js + shapeshift.css   the engine (tools/build-core.mjs), onboarding included: it is not a chunk of its own
//   shapeshift-voice.js + its worker  lazy, only when the visitor turns voice on (packages/core/voice-entry/build.mjs)
//   shapeshift-head.js               lazy, only when the visitor turns the head pointer on (packages/core/head-entry/build.mjs)
//   audit-axe.js                     axe-core, copied by sites:build; the sandbox loads it by URL
// Nothing here runs a build of the sites: the engine entry is bundled in memory with a metafile, and the build scripts are read as text.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

/** Every file name a script writes into dist: `outfile: join(dir, 'name')`, `join(dist, 'name')` and the default of an `out` option. */
const outputs = (text) => [...text.matchAll(/(?:outfile|out)\b[^\n]*?join\((?:outDir|dist|[a-z]+), '([\w-]+\.(?:js|css))'\)/g)].map((m) => m[1]);

describe('the files the build makes', () => {
  it('the engine is shapeshift.js and shapeshift.css; voice and head are lazy files of their own', () => {
    expect(outputs(read('tools/build-core.mjs')).sort()).toEqual(['shapeshift.css', 'shapeshift.js']);
    expect(outputs(read('packages/core/voice-entry/build.mjs')).sort()).toEqual(['shapeshift-voice-worker.js', 'shapeshift-voice.js']);
    expect(outputs(read('packages/core/head-entry/build.mjs'))).toContain('shapeshift-head.js');
  });

  it('there is no onboarding chunk: no build script writes one', () => {
    for (const script of ['tools/build-core.mjs', 'packages/core/voice-entry/build.mjs', 'packages/core/head-entry/build.mjs', 'tools/sites-build.mjs']) {
      expect(read(script), script).not.toMatch(/onboarding\.js|shapeshift-onboarding/);
    }
  });

  it('sites:build copies exactly the chunks and data files a site loads, each into sites/<site>/shapeshift/', () => {
    const text = read('tools/sites-build.mjs');
    const copied = [...text.matchAll(/\[(?:join\([^)]*\)), '([^']+)'\]/g)].map((m) => m[1]);
    for (const name of ['shapeshift.js', 'shapeshift.css', 'audit-axe.js', 'catalog.schema.json', 'en.json', 'hi.json']) expect(copied, name).toContain(name);
    expect(text).toContain('[join(dist, BUILD_INFO_FILE), BUILD_INFO_FILE]'); // build-info.json, the record deploy/stage.mjs reads
    expect(text).toContain("'shapeshift-head.js'");
    expect(text).toContain("['shapeshift-voice.js', 'shapeshift-voice-worker.js']");
    expect(text).toContain("join(root, 'node_modules/axe-core/axe.min.js'), 'audit-axe.js'");
  });

  it('every site folder ignores the generated files, so none of them is committed (D-80)', () => {
    const ignore = read('.gitignore');
    for (const name of ['shapeshift.js', 'shapeshift.css', 'audit-axe.js', 'shapeshift-head.js', 'shapeshift-voice.js', 'build-info.json']) {
      expect(ignore, name).toContain(`/sites/*/shapeshift/${name}`);
    }
  });
});

describe('what is inside shapeshift.js', () => {
  it('holds the onboarding, and none of the lazy chunks', async () => {
    const result = await build({
      bundle: true, minify: false, logLevel: 'silent', write: false, metafile: true, platform: 'browser', format: 'esm', target: 'es2022',
      entryPoints: [join(root, 'packages/core/src/index.ts')], outfile: join(root, 'packages/core/dist/chunks-probe.js'),
      define: { __SS_ALLOW_FAULTS__: 'false', __SS_DEBUG__: 'false' },
    });
    const inputs = Object.keys(result.metafile.inputs).map((p) => p.replaceAll('\\', '/'));
    expect(inputs.some((p) => p.includes('packages/core/src/onboarding/')), 'the onboarding screens').toBe(true);
    for (const lazy of ['voice-entry/', 'head-entry/', 'onnxruntime', '@mediapipe']) expect(inputs.filter((p) => p.includes(lazy)), lazy).toEqual([]);
  }, 120_000);
});
