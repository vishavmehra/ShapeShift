// What the opt-in controls and voice's new pieces must never do, read from the source (comments removed), and what the
// main bundle must never contain. The engine-wide guards (tools/check-core-surface.mjs, S1) say the same about the
// network and workers; this adds the privacy rules for the pieces that touch a microphone, a camera or a dialog.
import { readdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../../src/input/', import.meta.url);
const ENTRY = new URL('../../../voice-entry/', import.meta.url);
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const read = (dir: URL, file: string): string => readFileSync(new URL(file, dir), 'utf8');
const code = (dir: URL, file: string): string => strip(read(dir, file));

const CONTROLS = readdirSync(new URL('controls/', SRC)).filter((f) => f.endsWith('.ts')).map((f) => `controls/${f}`);
const VOICE_NEW = ['candidates.ts', 'dialog-watch.ts', 'voice-controller.ts', 'worker-model.ts', 'worker-protocol.ts'].map((f) => `voice/${f}`);

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /(?<![\w$.])fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts/],
  ['dynamic import or a worker of its own', /(?<![\w$.])import\s*\(|new\s+Worker|SharedWorker/],
  ['storage', /localStorage|sessionStorage|indexedDB|document\s*\.\s*cookie|caches\s*\./],
  ['markup from a string (R4)', /innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write|DOMParser|createContextualFragment/],
  ['a URL literal', /https?:\/\//],
  ['code from strings', /(?<![\w$.])eval\s*\(|new\s+Function/],
  ['assistive-technology detection (R7)', /userAgent|NVDA|JAWS|VoiceOver|screenReader|matchMedia\(\s*['"]\(prefers-reduced-motion/i],
  ['logging', /console\s*\./],
  ['a model or a turn (R2)', /streamTurn|askVisitor|\bllm\b|completion/i],
];

describe('source surface of the controls and the new voice pieces', () => {
  it('has the files it should', () => {
    expect(CONTROLS).toEqual(expect.arrayContaining(['controls/ss-voice-control.ts', 'controls/ss-head-control.ts', 'controls/head-controller.ts', 'controls/paint.ts']));
    expect(CONTROLS.length).toBeGreaterThanOrEqual(9);
  });

  it.each([...CONTROLS, ...VOICE_NEW])('%s uses nothing it should not', (file) => {
    const text = code(SRC, file);
    for (const [what, pattern] of FORBIDDEN) expect({ file, what, hit: pattern.exec(text)?.[0] ?? null }).toEqual({ file, what, hit: null });
  });

  // WCAG 2.5.1 (pointer gestures) and 2.5.7 (dragging): every control is a native button that a single tap or click works.
  // No file in the input folder listens to anything but click, and none names a path, multi-point or dragging event.
  it('needs no gesture: the only listener is click, and no pointer path, touch, drag, wheel or gesture event is named', () => {
    const HEAD = readdirSync(new URL('head/', SRC)).filter((f) => f.endsWith('.ts')).map((f) => `head/${f}`);
    const GESTURE = /\b(pointer(move|down|up|cancel)|mouse(move|down|up)|touch(start|move|end|cancel)|drag\w*|drop|wheel|gesture\w+|swipe|pinch)\b/i;
    for (const file of [...CONTROLS, ...VOICE_NEW, ...HEAD]) {
      const text = code(SRC, file);
      const events = [...text.matchAll(/addEventListener\(\s*['"]([\w-]+)['"]/g)].map((m) => m[1]);
      expect({ file, events: events.filter((e) => e !== 'click') }).toEqual({ file, events: [] });
      expect({ file, hit: GESTURE.exec(text)?.[0] ?? null }).toEqual({ file, hit: null });
    }
  });

  it('keeps every file within 300 lines (R12)', () => {
    for (const file of [...CONTROLS, ...VOICE_NEW]) expect({ file, ok: read(SRC, file).split('\n').length <= 300 }).toEqual({ file, ok: true });
    for (const file of ['entry.ts', 'worker.ts', 'build.mjs']) expect({ file, ok: read(ENTRY, file).split('\n').length <= 300 }).toEqual({ file, ok: true });
  });

  it('a word shown to the visitor is a copy key: every string literal that looks like a sentence is a key or CSS', () => {
    for (const file of CONTROLS) {
      const sentences = (code(SRC, file).match(/'[A-Z][a-z]+( [a-z]+){2,}[^']*'/g) ?? []).filter((s) => !s.includes('input.'));
      expect({ file, sentences }).toEqual({ file, sentences: [] });
    }
  });
});

describe('the voice chunk and its worker', () => {
  it('only ever load files from their own origin: no URL literal, and the worker fetches without credentials', () => {
    for (const file of ['entry.ts', 'worker.ts']) expect({ file, hit: /https?:\/\//.exec(code(ENTRY, file))?.[0] ?? null }).toEqual({ file, hit: null });
    expect(code(ENTRY, 'worker.ts')).toContain("credentials: 'omit'");
  });

  it('the worker checks the engine against its pin before ORT is given it, and refuses a loader on another origin', () => {
    const text = code(ENTRY, 'worker.ts');
    expect(text.indexOf('ModelIntegrityError')).toBeGreaterThan(-1);
    expect(text.indexOf('runtime.wasm.sha256')).toBeLessThan(text.indexOf('wasmBinary'));
    expect(text).toContain('sameOrigin(runtime.glue, origin)');
  });

  it('the chunk makes its Worker through a same-origin Trusted Types policy', () => {
    const text = code(ENTRY, 'entry.ts');
    expect(text).toContain("createPolicy('ss-voice'");
    expect(text).toContain('sameOrigin(url, location.origin)');
  });

  it('tests can replace the recognizers; production cannot reach a server one (none exists in the options)', () => {
    expect(code(ENTRY, 'entry.ts')).toMatch(/recognizers\?: readonly Recognizer\[\]/);
  });
});

describe('the lazy pieces stay out of the main bundle', () => {
  const entry = decodeURIComponent(new URL('../../../src/index.ts', import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, '');
  const controlsOnly = CONTROLS.map((f) => `import './${f.replace('controls/', '').replace('.ts', '')}';`).join('\n');
  const inputsOf = async (options: Parameters<typeof build>[0]): Promise<string[]> => {
    const r = await build({ bundle: true, write: false, metafile: true, platform: 'browser', format: 'esm', logLevel: 'silent', ...options });
    return Object.keys(r.metafile?.inputs ?? {});
  };

  it('the two control elements, with everything they import, pull in no voice or head module (types only)', async () => {
    const inputs = await inputsOf({ stdin: { contents: controlsOnly, resolveDir: decodeURIComponent(new URL('controls/', SRC).pathname).replace(/^\/(?=[A-Za-z]:)/, ''), loader: 'ts' } });
    expect(inputs.some((p) => p.includes('input/controls'))).toBe(true); // the graph really was read
    expect(inputs.filter((p) => p.includes('input/voice') || p.includes('input/head'))).toEqual([]);
  }, 60_000);

  it('and the main bundle itself has no voice module', async () => {
    const inputs = await inputsOf({ entryPoints: [entry] });
    expect(inputs.filter((p) => p.includes('input/voice'))).toEqual([]);
  }, 60_000);
});
