#!/usr/bin/env node
// Builds the voice chunk and its worker into packages/core/dist: shapeshift-voice.js (the page's side: matcher, confirm
// ladder, recognizers, the control's controller) and shapeshift-voice-worker.js (the ONNX runtime and the speech model).
// Both are ESM, minified, one file each; the model, the ONNX wasm and its loader are separate files from
// tools/fetch-models.mjs. Called by tools/build-core.mjs right after the engine bundle (which empties dist/ first), and
// runnable alone: `node packages/core/voice-entry/build.mjs [--out-dir <dir>]`. Like head-entry it proves, after every build:
//   1. neither file compiles code from strings (the pages' CSP has no 'unsafe-eval'): tools/check-no-eval.mjs;
//   2. shapeshift.js holds none of voice's own markers (the recognizer, the microphone, the ONNX runtime).
// The hashes and sizes of every file the chunk loads come from tools/models.lock.json (feature `voice`), so the chunk and
// the files cannot disagree. A lock without that feature, or an installed onnxruntime-web of another version than the
// lock's, fails the build (the JavaScript and the wasm must match).
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const outDir = args.includes('--out-dir') ? resolve(args[args.indexOf('--out-dir') + 1] ?? '') : join(root, 'packages/core/dist');
const fail = (message) => {
  console.error(`voice chunk FAILED: ${message}`);
  process.exit(1);
};

const voice = JSON.parse(readFileSync(join(root, 'tools/models.lock.json'), 'utf8')).features?.voice;
if (voice === undefined) fail('tools/models.lock.json has no `voice` feature');
const pin = (path) => {
  const f = voice.files.find((x) => x.path === path);
  if (f === undefined) fail(`tools/models.lock.json has no ${path} under features.voice`);
  return { path: `./models/${f.path}`, sha256: f.sha256, bytes: f.bytes };
};
const ortPkg = join(root, 'node_modules/onnxruntime-web/package.json');
if (!existsSync(ortPkg)) fail('onnxruntime-web is not installed (npm ci)');
const version = JSON.parse(readFileSync(ortPkg, 'utf8')).version;
if (version !== voice.requires['onnxruntime-web']) fail(`onnxruntime-web ${version} is installed but tools/models.lock.json pins the wasm for ${voice.requires['onnxruntime-web']}`);

const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', platform: 'browser', format: 'esm', target: 'es2022' };
await build({
  ...common,
  entryPoints: [join(root, 'packages/core/voice-entry/entry.ts')],
  outfile: join(outDir, 'shapeshift-voice.js'),
  define: {
    __VOICE_BUILD__: JSON.stringify({
      ...voice.meta,
      files: { encoder: pin('moonshine/encoder_model_quantized.onnx'), decoder: pin('moonshine/decoder_model_merged_quantized.onnx'), tokenizer: pin('moonshine/tokenizer.json') },
      runtime: { glue: pin('ort/ort-wasm-simd-threaded.mjs').path, wasm: pin('ort/ort-wasm-simd-threaded.wasm') },
    }),
  },
});
await build({ ...common, entryPoints: [join(root, 'packages/core/voice-entry/worker.ts')], outfile: join(outDir, 'shapeshift-voice-worker.js') });

for (const name of ['shapeshift-voice.js', 'shapeshift-voice-worker.js']) {
  const noEval = spawnSync(process.execPath, [join(root, 'tools/check-no-eval.mjs'), join(outDir, name)], { encoding: 'utf8' });
  if (noEval.status !== 0) fail(`${name}: ${noEval.stdout}${noEval.stderr}`.trim());
}

// What only voice has: if any of it is in the main bundle, the lazy chunk is not lazy.
const MARKERS = ['processLocally', 'createScriptProcessor', 'onnxruntime', 'getUserMedia', 'createMediaStreamSource'];
const main = join(outDir, 'shapeshift.js');
if (existsSync(main)) {
  const text = readFileSync(main, 'utf8');
  const leaked = MARKERS.filter((m) => text.includes(m));
  if (leaked.length > 0) fail(`shapeshift.js contains voice code (${leaked.join(', ')}); only voice-entry may import src/input/voice`);
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
for (const name of ['shapeshift-voice.js', 'shapeshift-voice-worker.js']) {
  const file = join(outDir, name);
  console.log(`${name} ${kb(statSync(file).size)} raw, ${kb(gzipSync(readFileSync(file), { level: 9 }).length)} gzip (onnxruntime-web ${version}); shapeshift.js has none of it`);
}
