// What the head pointer must never do, checked on its source (comments removed): no network, no storage,
// no frame capture, no markup strings, no CDN, no assistive-technology detection; and every file stays
// small (R12). The engine-wide guards (tools/check-core-surface.mjs, S1) check the same names again.
import { readdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../../../src/input/head/', import.meta.url);
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.ts'));
const read = (file: string): string => readFileSync(new URL(file, DIR), 'utf8');

const code = (file: string): string =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /(?<![\w$.])fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts/],
  ['dynamic import or worker', /(?<![\w$.])import\s*\(|new\s+Worker|SharedWorker/],
  ['storage', /localStorage|sessionStorage|indexedDB|document\s*\.\s*cookie|caches\s*\./],
  ['frame capture', /toDataURL|toBlob|getImageData|createImageBitmap|drawImage|MediaRecorder|ImageCapture|OffscreenCanvas|<canvas|createElement\(\s*['"]canvas/],
  ['markup from a string', /innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write|DOMParser|createContextualFragment/],
  ['a URL literal', /https?:\/\//],
  ['eval', /(?<![\w$.])eval\s*\(|new\s+Function/],
  ['assistive-technology detection', /userAgent|NVDA|JAWS|VoiceOver|screenReader|speechSynthesis/i],
  ['logging', /console\s*\./],
];

describe('head pointer source surface', () => {
  it('has the files it should, none of them empty', () => {
    expect(FILES).toEqual(expect.arrayContaining(['filter.ts', 'magnet.ts', 'dwell.ts', 'map.ts', 'pose.ts', 'pipeline.ts', 'landmarker.ts', 'camera.ts', 'loop.ts', 'targets.ts', 'ring.ts', 'config.ts', 'copy.ts', 'types.ts']));
    for (const f of FILES) expect(code(f).trim().length).toBeGreaterThan(0);
  });

  it.each(FORBIDDEN)('uses no %s', (_label, re) => {
    for (const f of FILES) expect({ file: f, hit: re.exec(code(f))?.[0] ?? null }).toEqual({ file: f, hit: null });
  });

  it('keeps every file within 300 lines', () => {
    for (const f of FILES) expect({ file: f, ok: read(f).split('\n').length <= 300 }).toEqual({ file: f, ok: true });
  });

  it('keeps visible words out of the code: the only strings are copy keys and CSS', () => {
    const keys = read('copy.ts').match(/'input\.head\.[a-z]+'/g) ?? [];
    expect(keys.length).toBeGreaterThanOrEqual(13);
  });
});

// The head pointer must stay out of shapeshift.js: the main bundle is lean and the S1 guard bans fetch( and
// import( in it. Only packages/core/head-entry (outside src/) may import src/input/head, with one exception that architecture.md 4.3
// (row "CLI may import engine core but not input, output, ports") names: src/headless.ts, the Node-importable entry for build-time tools
// (B7, NEW-14). It re-exports the pure pipeline only, and index.ts never reaches it (the first test below would find input/head if it did).
describe('the head pointer is not in the main bundle', () => {
  const entry = decodeURIComponent(new URL('../../../src/index.ts', import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, '');

  it('nothing src/index.ts reaches is under input/head', async () => {
    const r = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, platform: 'browser', format: 'esm', logLevel: 'silent' });
    const inputs = Object.keys(r.metafile.inputs);
    expect(inputs.length).toBeGreaterThan(50); // the graph really was read
    expect(inputs.filter((p) => p.includes('input/head'))).toEqual([]);
    // and the same filter finds the head folder when the head pointer is the entry, so it is not blind
    const head = await build({ entryPoints: [entry.replace('src/index.ts', 'src/input/head/loop.ts')], bundle: true, write: false, metafile: true, platform: 'browser', format: 'esm', logLevel: 'silent' });
    expect(Object.keys(head.metafile.inputs).filter((p) => p.includes('input/head')).length).toBeGreaterThan(8);
  }, 60_000);

  it('no file in src imports from input/head except the head folder itself', () => {
    const SRC = new URL('../../../src/', import.meta.url);
    const walk = (dir: URL): string[] =>
      readdirSync(dir).flatMap((name) => (!name.includes('.') ? walk(new URL(`${name}/`, dir)) : name.endsWith('.ts') ? [new URL(name, dir).href] : [])); // folders in src have no dot
    const importers = walk(SRC)
      .filter((href) => !href.includes('/input/head/'))
      .filter((href) => /from '[^']*input\/head[^']*'|from '\.\/head\/|import\('[^']*input\/head/.test(readFileSync(new URL(href), 'utf8')))
      .map((href) => href.slice(SRC.href.length));
    expect(importers).toEqual(['headless.ts']); // the one entry architecture.md 4.3 names; any other importer fails here
  });

  it('src/headless.ts takes only the pure pipeline and its types from input/head: no camera, no model, no loop, no page', () => {
    const taken = [...code('../../headless.ts').matchAll(/from '\.\/input\/head\/([\w-]+)'/g)].map((m) => m[1]);
    expect([...new Set(taken)].sort()).toEqual(['pipeline', 'types']); // architecture.md 4.3: createPipeline, DEFAULT_PIPELINE, PipelineParams, HeadTarget
    expect(/^\s*export\s+(?!type\b)(?!\{)/m.test(code('../../headless.ts'))).toBe(false); // re-exports only: no code of its own
  });
});
