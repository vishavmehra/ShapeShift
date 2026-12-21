// R2 and the privacy rules, guarded by reading the source: the tap path in input/ has no model, no
// network and no storage, and nothing in it names a port, the runtime, the vault or the profile.
// (Later input modules such as voice/ load model weights from our own origin; they get their own
// guard. This one covers the bus, the DOM targets and the keyboard adapter.)
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../src/input/', import.meta.url);
const FILES = ['intent-bus.ts', 'dom-targets.ts', ...readdirSync(new URL('keyboard/', SRC)).map((f) => `keyboard/${f}`)];
const code = (file: string): string =>
  readFileSync(new URL(file, SRC), 'utf8')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*'))
    .join('\n');

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['network', /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/],
  ['model or turn', /\b(streamTurn|askVisitor|llm|completion|pipeline|transformers)\b/i],
  ['storage', /\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/],
  ['timers (the tap path has none)', /\b(setTimeout|setInterval|requestAnimationFrame)\b/],
  ['dynamic markup (R4)', /\b(innerHTML|outerHTML|insertAdjacentHTML)\b/],
  ['code from strings', /\b(eval|new Function)\b/],
  ['logging', /\bconsole\./],
  ['an import from ports, runtime, vault, steward or the profile', /from '\.\.?\/(\.\.\/)?(ports|steward|vault)\/|\/runtime\//],
];

describe('input/ tap path is model-free, network-free and quiet', () => {
  it('has the files this test expects', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(4);
  });

  it.each(FILES)('%s', (file) => {
    const text = code(file);
    for (const [what, pattern] of FORBIDDEN) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it('the only things input/ imports from the engine are types', () => {
    for (const file of FILES) {
      for (const line of code(file).split('\n')) {
        if (/from '\.\.\/(shell|types)/.test(line)) expect(line, file).toMatch(/^import type /);
      }
    }
  });
});
