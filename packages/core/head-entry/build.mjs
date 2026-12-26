#!/usr/bin/env node
// Builds the head-pointer chunk: packages/core/dist/shapeshift-head.js (ESM, minified, one file, MediaPipe's
// JavaScript inside; its WASM and the model are separate files from tools/fetch-models.mjs). Run by
// `npm run sites:build` right after tools/build-core.mjs, which empties dist/ first, so order matters.
//   node packages/core/head-entry/build.mjs [--mediapipe-dir <unpacked @mediapipe/tasks-vision>] [--out <file>]
// The same folder can come from SHAPESHIFT_MEDIAPIPE_DIR (a way to run the whole of sites:build in a test).
// It is a build of its own so that nothing of it can reach shapeshift.js, and it proves that after every build:
//   1. the chunk compiles no code from strings (the pages' CSP has no 'unsafe-eval'): tools/check-no-eval.mjs;
//   2. shapeshift.js holds none of the chunk's markers (camera frame loop, MediaPipe, head copy keys).
// The face landmarker's SHA-256 and the download size come from tools/models.lock.json, so the chunk and the
// files fetch-models.mjs puts next to it cannot disagree. Until @mediapipe/tasks-vision is installed this
// prints a WARNING and builds nothing (exit 0), so the engine still builds; with it installed, a failure fails.
// `--mediapipe-dir` is for tests that build against an unpacked copy; sites-build never passes it, and a real
// build leaves the variable unset.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const dist = join(root, 'packages/core/dist');
const args = process.argv.slice(2);
const out = args.includes('--out') ? resolve(args[args.indexOf('--out') + 1] ?? '') : join(dist, 'shapeshift-head.js');
const unpacked = args.includes('--mediapipe-dir') ? args[args.indexOf('--mediapipe-dir') + 1] : process.env.SHAPESHIFT_MEDIAPIPE_DIR;
const pkgDir = unpacked ? resolve(unpacked) : join(root, 'node_modules/@mediapipe/tasks-vision');
const fail = (message) => {
  console.error(`head chunk FAILED: ${message}`);
  process.exit(1);
};

const head = JSON.parse(readFileSync(join(root, 'tools/models.lock.json'), 'utf8')).features.head;
const model = head.files.find((f) => f.path === 'face_landmarker.task');
if (model === undefined) fail('tools/models.lock.json has no face_landmarker.task under features.head');

const manifest = join(pkgDir, 'package.json');
if (!existsSync(manifest)) {
  console.log(`WARNING: @mediapipe/tasks-vision is not installed (${pkgDir}), so shapeshift-head.js was not built and no site gets the head pointer`);
  process.exit(0);
}
const version = JSON.parse(readFileSync(manifest, 'utf8')).version;
const wanted = head.requires['@mediapipe/tasks-vision'];
if (version !== wanted) fail(`@mediapipe/tasks-vision ${version} is installed but tools/models.lock.json pins the WASM for ${wanted}; the JavaScript and the WASM must match`);

await build({
  entryPoints: [join(root, 'packages/core/head-entry/entry.ts')],
  outfile: out,
  bundle: true,
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  logOverride: { 'package.json': 'silent' }, // the package's own export-condition order; not ours to fix
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  ...(unpacked ? { alias: { '@mediapipe/tasks-vision': join(pkgDir, 'vision_bundle.mjs') } } : {}),
  define: { __HEAD_BUILD__: JSON.stringify({ modelSha256: model.sha256, downloadBytes: head.files.reduce((n, f) => n + f.bytes, 0) }) },
});

const noEval = spawnSync(process.execPath, [join(root, 'tools/check-no-eval.mjs'), out], { encoding: 'utf8' });
if (noEval.status !== 0) fail(`${noEval.stdout}${noEval.stderr}`.trim());

// What only the head pointer has: if any of it is in the main bundle, the lazy chunk is not lazy. (Not the
// `input.head.*` copy keys: those are in en.json, which the main bundle carries on purpose.)
// `data-ss-head` must not match the shell's own `data-ss-header` (shell/extensions.ts), so it is a pattern with an end.
const MARKERS = ['requestVideoFrameCallback', 'faceLandmarks', 'modelAssetBuffer', /data-ss-head(?![\w-])/, 'face_landmarker'];
const main = join(dist, 'shapeshift.js');
if (existsSync(main)) {
  const text = readFileSync(main, 'utf8');
  const leaked = MARKERS.filter((m) => (typeof m === 'string' ? text.includes(m) : m.test(text)));
  if (leaked.length > 0) fail(`shapeshift.js contains head-pointer code (${leaked.map(String).join(', ')}); only head-entry may import src/input/head`);
}

const bytes = readFileSync(out);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`shapeshift-head.js ${kb(statSync(out).size)} raw, ${kb(gzipSync(bytes, { level: 9 }).length)} gzip (@mediapipe/tasks-vision ${version}); shapeshift.js has none of it`);
