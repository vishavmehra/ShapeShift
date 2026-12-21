/**
 * Icon set: docs/assets.md §2 (set and rules), A-01 (sprite file, <= 8 KB, Apache-2.0) and §9D
 * (size budget). The sprite file is generated from icons.ts, so this test fails on drift.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSprite, ICON_NAMES, ICON_PATHS } from '../../src/catalog/icons';

// Oracle copied from assets.md §2.1, in table order. Not derived from the code under test.
const DOC_ICONS = [
  'check', 'alert', 'info', 'back', 'help', 'calendar', 'people', 'bed', 'car',
  'lock', 'share', 'mic', 'speaker', 'head', 'undo', 'external', 'eye', 'settings',
];

const SPRITE_BUDGET_BYTES = 8 * 1024; // assets.md A-01 and §9D: icons <= 8 KB

const file = readFileSync(new URL('../../src/catalog/icons.svg', import.meta.url), 'utf8');

describe('icon set', () => {
  it('is exactly the documented set', () => {
    expect([...ICON_NAMES]).toEqual(DOC_ICONS);
  });

  it('has the sprite file in step with icons.ts', () => {
    expect(file).toBe(buildSprite());
  });

  it('keeps the sprite inside the 8 KB budget', () => {
    expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(SPRITE_BUDGET_BYTES);
  });

  it('declares the licence in the file', () => {
    expect(file).toContain('Apache-2.0');
  });

  it('has one symbol per icon, painted with currentColor on a 24 px grid with 2 px round strokes', () => {
    const symbols = file.match(/<symbol [^>]*>/g) ?? [];
    expect(symbols).toHaveLength(DOC_ICONS.length);
    for (const name of DOC_ICONS) {
      const tag = symbols.find((s) => s.includes(`id="ss-icon-${name}"`));
      expect(tag, name).toBeDefined();
      for (const attr of [
        'viewBox="0 0 24 24"',
        'fill="none"',
        'stroke="currentColor"',
        'stroke-width="2"',
        'stroke-linecap="round"',
        'stroke-linejoin="round"',
      ]) {
        expect(tag, `${name} ${attr}`).toContain(attr);
      }
    }
  });

  it('contains only shapes: no script, link, style, event handler or colour literal', () => {
    expect(file).not.toMatch(/<script|<style|<image|<foreignObject|href=|\son[a-z]+=|#[0-9a-f]{3,8}\b|rgb\(/i);
  });

  it('uses only path commands that need no external data', () => {
    for (const [name, d] of Object.entries(ICON_PATHS)) {
      expect(d, name).toMatch(/^[MmLlHhVvAaCcQqZz0-9.\s-]+$/);
    }
  });
});
