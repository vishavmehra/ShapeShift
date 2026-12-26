/**
 * The scope the project promised is the scope the repository holds (T-408): THREE modes (lean, large-simple, one-step) and one gate, a full
 * booking with zero model calls, in each of them. No browser: it reads the files, so a fourth mode that appears in one place only, or a mode
 * the gate no longer loops over, turns this red instead of drifting.
 *   the page    the hotel's and the taxi's choosers offer exactly the three, by the data-shaped-mode hook (D-139, NEW-37); the Steward has none
 *   the code    the shell maps each mode to a preset and to a plain-copy flag, and the profile family map names the same three
 *   the proof   the gate spec loops over the three modes, asserts zero /llm requests, and every mode has its regression snapshots
 * P0 and P1 are rows in the tracker, not code: what is still open there is said in the report, not asserted here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { MODES } from '../support/gate';

const root = new URL('../../', import.meta.url);
const path = (file: string): string => decodeURIComponent(new URL(file, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const textOf = (file: string): string => readFileSync(path(file), 'utf8');

/** The keys of the object literal that follows `export const <name>` in a source file (single-word or quoted keys). */
function keysOf(file: string, name: string): string[] {
  const body = new RegExp(`export const ${name}[^=]*=\\s*\\{([^}]*)\\}`).exec(textOf(file))?.[1] ?? '';
  return [...body.matchAll(/(?:^|,|\{)\s*'?([a-z][a-z-]*)'?\s*:/g)].map((m) => m[1] as string);
}

test('the gate helpers name exactly three modes', () => {
  expect([...MODES]).toEqual(['lean', 'large-simple', 'one-step']);
});

test('the hotel page offers exactly the three modes, once each, by the data-shaped-mode hook', () => {
  const found = [...textOf('sites/hotel/index.html').matchAll(/data-shaped-mode="([^"]+)"/g)].map((m) => m[1]);
  expect(found, 'modes on the chooser').toEqual([...MODES]);
});

// NEW-37 (README l.85): the taxi has Site mode, so its home page offers the same three, once each, and its other pages only link to that
// chooser (js/shaped-slot.js), never carry a second one.
test('the taxi home page offers exactly the three modes, once each; its other pages link to it and carry none', () => {
  const found = [...textOf('sites/taxi/index.html').matchAll(/data-shaped-mode="([^"]+)"/g)].map((m) => m[1]);
  expect(found, 'modes on the taxi chooser').toEqual([...MODES]);
  for (const page of ['quote', 'booking', 'help']) {
    const file = path(`sites/taxi/${page}.html`);
    if (!existsSync(file)) continue;
    expect(readFileSync(file, 'utf8'), `taxi ${page} chooser`).not.toContain('data-shaped-mode');
  }
});

test('the Steward does not offer a mode of its own (it uses the visitor\'s)', () => {
  const page = path('sites/steward/index.html');
  if (!existsSync(page)) return;
  expect(readFileSync(page, 'utf8'), 'steward chooser').not.toContain('data-shaped-mode');
});

test('the shell maps each of the three modes to a preset and to plain copy, and the profile family map names the same three', () => {
  expect(keysOf('packages/core/src/shell/modes.ts', 'MODE_PRESET').sort(), 'MODE_PRESET').toEqual([...MODES].sort());
  expect(keysOf('packages/core/src/shell/modes.ts', 'MODE_PLAIN').sort(), 'MODE_PLAIN').toEqual([...MODES].sort());
  expect(keysOf('packages/core/src/profile/family.ts', 'FAMILY_PRESET').sort(), 'FAMILY_PRESET').toEqual([...MODES].sort());
});

test('the gate spec runs the booking in every mode and asserts that no request went to /llm/*', () => {
  const gate = textOf('tests/e2e/gate.spec.ts');
  expect(gate, 'the loop').toContain('for (const mode of MODES)');
  expect(gate, 'the zero-model assertion on the paths').toMatch(/modelPaths\(\)[^\n]*\)\.toEqual\(\[\]\)/);
  expect(gate, 'the zero-model assertion on the count').toMatch(/expect\(modelCalls\(\)\)\.toBe\(0\)/);
});

test('each mode has a gate journey snapshot and plan snapshots at both widths', () => {
  const folder = path('tests/regression/__snapshots__');
  test.skip(!existsSync(folder), 'the regression snapshots are not in this checkout');
  const files = new Set(readdirSync(new URL('tests/regression/__snapshots__/', root), { recursive: true }));
  const missing = MODES.flatMap((mode) => [`journey-${mode}.json`, `plans-${mode}-480.txt`, `plans-${mode}-844.txt`]).filter((f) => !files.has(f));
  expect(missing, 'snapshots missing').toEqual([]);
});

test('no fourth mode appears in a snapshot name', () => {
  const folder = path('tests/regression/__snapshots__');
  test.skip(!existsSync(folder), 'the regression snapshots are not in this checkout');
  const names = readdirSync(new URL('tests/regression/__snapshots__/', root), { recursive: true }).flatMap((f) => /^(?:journey|plans)-(.+?)(?:-\d+)?\.(?:json|txt)$/.exec(f)?.[1] ?? []);
  expect([...new Set(names)].filter((mode) => !(MODES as readonly string[]).includes(mode)), 'modes in snapshot names').toEqual([]);
});
