// R2 and R6, by reading the source of the recognizer-side files (the matcher and ladder have their own
// guard, pure.test.ts): no network of their own, no storage, no timers, no logging, no model and no
// audio capture except through the browser's recognizer or the injected microphone; the browser
// recognizer is only ever asked for local recognition; and Moonshine fetches only the pinned files of
// its manifest. A change that adds a server mode or a CDN has to delete this test to pass.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../../src/input/voice/', import.meta.url);
const code = (file: string): string =>
  readFileSync(new URL(file, SRC), 'utf8')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*') && !l.trimStart().startsWith('/*'))
    .map((l) => l.replace(/\s\/\/.*$/, ''))
    .join('\n');

const FILES = ['recognizer.ts', 'web-speech.ts', 'voice-session.ts'];
const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker)\b/],
  ['a model or a turn', /\b(streamTurn|askVisitor|llm|completion|transformers|moonshine|onnx)\b/i],
  ['storage', /\b(localStorage|sessionStorage|indexedDB|document\.cookie|caches)\b/],
  ['a clock or timer', /\b(Date|performance|setTimeout|setInterval|requestAnimationFrame)\b/],
  ['randomness', /\bMath\.random\b|\bcrypto\b/],
  ['the page', /\b(document|window|navigator|HTMLElement)\b/],
  ['audio capture of its own', /\b(getUserMedia|mediaDevices|AudioContext|MediaRecorder)\b/],
  ['speech output', /\bspeechSynthesis\b/],
  ['logging', /\bconsole\./],
  ['code from strings', /\b(eval|new Function)\b/],
  ['an import beyond its own folder, the thresholds and the bus types', /from '\.\.\/(?!\.\.\/config\/thresholds|intent-bus')[^']*'|from '\.\.\/\.\.\/(?!config\/thresholds')[^']*'/],
];

describe('the recognizer side keeps to its own folder and touches no network', () => {
  it.each(FILES)('%s', (file) => {
    const text = code(file);
    for (const [what, pattern] of FORBIDDEN) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it('what it imports from the bus is a type only', () => {
    for (const file of FILES) {
      for (const line of code(file).split('\n')) {
        if (/from '\.\.\/intent-bus'/.test(line)) expect(line, file).toMatch(/^import type /);
      }
    }
  });
});

describe('the browser recognizer is only ever asked for local recognition', () => {
  const text = code('web-speech.ts');

  it('says true every time and never false', () => {
    expect(text).toMatch(/processLocally: true/); // available() and install()
    expect(text).toMatch(/processLocally = true/); // the instance
    expect(text).not.toMatch(/processLocally ?[:=] (?!true\b|boolean\b)/); // any value but true (the interface declares the type)
  });

  it('checks the attribute exists and reads back true before it starts', () => {
    expect(text).toMatch(/'processLocally' in rec\b/);
    expect(text).toMatch(/rec\.processLocally !== true/);
  });

  it('the session starts a recognizer only from talk(), and only when ready', () => {
    const session = code('voice-session.ts');
    expect(session.match(/\.start\(\)/g)).toHaveLength(1);
    expect(session).toMatch(/status !== 'ready'[^]*?\.start\(\)/);
  });
});

// ---- Moonshine: the on-device model path -------------------------------------------------------

const MOONSHINE_FILES = ['audio.ts', 'mic.ts', 'moonshine-manifest.ts', 'moonshine-model.ts', 'moonshine.ts', 'tokenizer.ts'];
const ON_DEVICE: ReadonlyArray<readonly [string, RegExp]> = FORBIDDEN.filter(([what]) => what !== 'a model or a turn' && what !== 'randomness' && what !== 'audio capture of its own').concat([
  ['a model or a turn', /\b(streamTurn|askVisitor|llm|completion|transformers)\b/i],
  ['randomness', /\bMath\.random\b|getRandomValues|randomUUID/],
  ['a web address in code (every URL comes from the pinned manifest)', /https?:\/\//],
  ['a dynamic import', /(?<![\w$.])import\s*\(/],
  ['a worker', /\bnew\s+Worker\b|\bSharedWorker\b|\bserviceWorker\b/],
]);

describe('the Moonshine path keeps to its own folder and touches no network', () => {
  it.each(MOONSHINE_FILES)('%s', (file) => {
    const text = code(file);
    for (const [what, pattern] of ON_DEVICE) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it('only mic.ts names the microphone and the audio graph, and only through the injected environment', () => {
    for (const file of MOONSHINE_FILES.filter((f) => f !== 'mic.ts')) {
      expect(/\b(getUserMedia|mediaDevices|AudioContext|createScriptProcessor|MediaRecorder)\b/.test(code(file)), file).toBe(false);
    }
    const mic = code('mic.ts');
    expect(mic).toMatch(/env\.mediaDevices\.getUserMedia/);
    expect(mic).not.toMatch(/\b(navigator|globalThis|window)\b/);
    expect(mic).toMatch(/track\.stop\(\)/); // every track is stopped on close
  });

  it('the loader fetches only the manifest\'s own files, and loads the runtime only after the hash check', () => {
    const model = code('moonshine-model.ts');
    expect(model.match(/fetchBytes\(/g)).toHaveLength(1);
    expect(model).toMatch(/fetchBytes\(file\.url[,)]/); // the manifest file's own url, with or without the progress callback
    const check = model.indexOf('(await sha256(bytes)) !== file.sha256');
    expect(check).toBeGreaterThan(-1);
    expect(model.indexOf('deps.loadOrt(')).toBeGreaterThan(check);
    expect(model.indexOf('InferenceSession.create')).toBeGreaterThan(check);
  });

  it('the manifest refuses any URL off the page origin before the loader is reached', () => {
    expect(code('moonshine-manifest.ts')).toMatch(/!sameOrigin\(url, origin\)/);
    expect(code('moonshine.ts')).toMatch(/readManifest\(config\.manifest, config\.origin\)/);
  });
});
