// R2 and R6, by reading the source of the three recognizer-side files (the matcher and ladder have
// their own guard, pure.test.ts): no network of their own, no storage, no timers, no logging, no model
// and no audio capture except through the browser's recognizer; and the browser recognizer is only
// ever asked for local recognition. A change that adds a server mode has to delete this test to pass.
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
