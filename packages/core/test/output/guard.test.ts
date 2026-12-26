// R2, R4 and R6 by reading the source: speech output is on-device, model-free and writes no markup. It reads texts,
// hands them to the browser's synthesis, and keeps nothing: no network, no storage, no logging, no model, no HTML
// from strings, and no AT detection. The only file that may name `speechSynthesis` is synth.ts; the only call to
// `Synth.speak(` is in speech.ts. A change that adds a server voice or a beacon has to delete this test.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../src/', import.meta.url);
const code = (file: string): string =>
  readFileSync(new URL(file, SRC), 'utf8')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*') && !l.trimStart().startsWith('/*'))
    .map((l) => l.replace(/\s\/\/.*$/, ''))
    .join('\n');

const FILES = ['output/synth.ts', 'output/voice-pick.ts', 'output/speech.ts', 'output/plan-text.ts', 'output/block-readers.ts', 'catalog/ss-speak-toggle.ts'];
const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker)\b/],
  ['a model or a turn', /\b(streamTurn|askVisitor|llm|completion|transformers|moonshine|onnx)\b/i],
  ['storage', /\b(localStorage|sessionStorage|indexedDB|document\.cookie|caches)\b/],
  ['a clock or timer', /\b(Date|performance|setTimeout|setInterval|requestAnimationFrame)\b/],
  ['logging', /\bconsole\./],
  ['markup from strings (R4)', /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment)\b/],
  ['code from strings', /\b(eval|new Function)\b/],
  ['assistive-technology detection', /\b(screenReader|screen-reader|isScreenReader|nvda|jaws|voiceover|aria-hidden|speechSynthesis\.pending)\b/i],
  ['the needs profile, a vault read or a peer', /\b(NeedsProfile|ProfileStore|VaultReader|reveal|ability|peer)\b/],
];

describe('speech output touches no network, storage, model, profile or markup', () => {
  it.each(FILES)('%s', (file) => {
    const text = code(file);
    for (const [what, pattern] of FORBIDDEN) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it('only synth.ts names the browser API; only speech.ts hands it text', () => {
    for (const file of FILES) {
      const text = code(file);
      if (file !== 'output/synth.ts') expect(/\b(speechSynthesis|SpeechSynthesisUtterance)\b/.test(text), `${file}: browser API`).toBe(false);
      if (file !== 'output/speech.ts' && file !== 'output/synth.ts') expect(/\bsynth\??\.speak\(/.test(text), `${file}: speaks`).toBe(false);
    }
    expect(code('output/speech.ts').match(/synth\??\.speak\(/g)).toHaveLength(1);
  });

  it('the output folder imports only types, thresholds, the catalog copy table and itself; the catalog element imports no engine module', () => {
    for (const file of FILES.filter((f) => f.startsWith('output/'))) {
      for (const line of code(file).split('\n')) {
        const from = /from '([^']+)'/.exec(line)?.[1];
        if (from === undefined || from.startsWith('./')) continue;
        expect(from, `${file}: ${line}`).toMatch(/^\.\.\/(config\/thresholds|types(\/profile)?|catalog\/catalog-copy)$/);
      }
    }
    expect(code('catalog/ss-speak-toggle.ts')).not.toMatch(/from '\.\.\/(output|input|steward|flow|ports|vault)/);
  });

  it('every number in the controller comes from thresholds.ts', () => {
    expect(code('output/speech.ts')).toMatch(/import \{ SPEECH_RATE \} from '\.\.\/config\/thresholds'/);
    expect(code('output/speech.ts')).not.toMatch(/rate:\s*\d|rate = \d/);
  });
});
