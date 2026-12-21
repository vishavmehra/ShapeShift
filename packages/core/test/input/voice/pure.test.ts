// R2, R6 and determinism, by reading the source: the matcher and the ladder have no model, no
// network, no storage, no clock, no randomness, no DOM, and no way to log what was said. They import
// only each other, the thresholds, and types from the intent bus. (The recognizer that will load
// Moonshine from our own origin is a different file and gets its own guard.)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../../src/input/voice/', import.meta.url);
const FILES = ['text.ts', 'lexicon.ts', 'match.ts', 'ladder.ts', 'types.ts'];
const code = (file: string): string =>
  readFileSync(new URL(file, SRC), 'utf8')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*') && !l.trimStart().startsWith('/*'))
    .join('\n');

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/],
  ['a model or a turn', /\b(streamTurn|askVisitor|llm|completion|transformers|moonshine|onnx)\b/i],
  ['storage', /\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/],
  ['a clock or timer', /\b(Date|performance|setTimeout|setInterval|requestAnimationFrame)\b/],
  ['randomness', /\bMath\.random\b|\bcrypto\b/],
  ['the DOM', /\b(document|window|navigator|HTMLElement)\b/],
  ['logging', /\bconsole\./],
  ['code from strings', /\b(eval|new Function)\b/],
  ['an import beyond its own folder, the thresholds and the bus types', /from '\.\.\/(?!\.\.\/config\/thresholds|intent-bus')[^']*'|from '\.\.\/\.\.\/(?!config\/thresholds')[^']*'/],
];

describe('voice matcher and ladder are pure', () => {
  it.each(FILES)('%s', (file) => {
    const text = code(file);
    for (const [what, pattern] of FORBIDDEN) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it('what it imports from outside its folder is a type only, except the thresholds', () => {
    for (const file of FILES) {
      for (const line of code(file).split('\n')) {
        if (/from '\.\.\/intent-bus'/.test(line)) expect(line, file).toMatch(/^import type /);
      }
    }
  });
});
