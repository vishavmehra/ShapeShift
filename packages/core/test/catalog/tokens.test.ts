/**
 * Guards tokens.css against its source tables. The oracle objects below are typed copies of
 * docs/config-and-thresholds.md §5, docs/assets.md §4.1 / §4.2 / §9A, so a drifting CSS value
 * fails here. `PROPOSED` values are checked against the contrast floors instead (see report).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { derive } from '../../src/derive/derive';
import { MODE_PRESET } from '../../src/shell/modes';
import type { PresetId } from '../../src/types';

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');
const componentsCss = read('../../src/catalog/components.css');
const tokensCss = read('../../src/catalog/tokens.css');

interface Rule {
  readonly media: string;
  readonly selectors: readonly string[];
  readonly decls: ReadonlyMap<string, string>;
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

function parseDecls(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of body.split(';')) {
    const at = part.indexOf(':');
    if (at >= 0) out.set(part.slice(0, at).trim(), squash(part.slice(at + 1)));
  }
  return out;
}

/** Flat CSS only: rules, and rules nested one level inside @media. Enough for tokens.css. */
function parseRules(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  let media = '';
  let i = 0;
  for (;;) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const prelude = squash(src.slice(i, open));
    if (prelude.startsWith('@media')) {
      media = prelude;
      i = open + 1;
      continue;
    }
    const close = src.indexOf('}', open);
    rules.push({
      media,
      selectors: prelude.split(',').map(squash),
      decls: parseDecls(src.slice(open + 1, close)),
    });
    i = close + 1;
    const rest = src.slice(i).trimStart();
    if (media !== '' && rest.startsWith('}')) {
      media = '';
      i = src.length - rest.length + 1;
    }
  }
  return rules;
}

const rules = parseRules(tokensCss);

function tokensOf(selector: string, media = ''): Record<string, string> {
  const out = new Map<string, string>();
  for (const r of rules) {
    if (r.media !== media || !r.selectors.includes(selector)) continue;
    for (const [name, value] of r.decls) out.set(name, value.toLowerCase());
  }
  return Object.fromEntries(out);
}

const COLOUR_TOKENS = [
  '--ss-bg', '--ss-fg', '--ss-muted', '--ss-accent', '--ss-accent-fg',
  '--ss-danger', '--ss-success', '--ss-focus-color', '--ss-border',
] as const;

const pickColours = (all: Record<string, string>): Record<string, string> =>
  Object.fromEntries(COLOUR_TOKENS.map((name) => [name, all[name] ?? '(missing)']));

// docs/config-and-thresholds.md §5 (one column per mode) and docs/assets.md §9A (h1 size).
const MODES = {
  lean: {
    '--ss-text-base': '1rem', '--ss-line-height': '1.5', '--ss-target': '44px', '--ss-gap': '8px',
    '--ss-focus-ring': '3px', '--ss-contrast-min': '4.5', '--ss-max-line': '70ch', '--ss-h1-size': '1.5rem',
  },
  'large-simple': {
    '--ss-text-base': '1.125rem', '--ss-line-height': '1.6', '--ss-target': '64px', '--ss-gap': '16px',
    '--ss-focus-ring': '4px', '--ss-contrast-min': '4.5', '--ss-max-line': '60ch', '--ss-h1-size': '1.75rem',
  },
  'one-step': {
    '--ss-text-base': '1.125rem', '--ss-line-height': '1.6', '--ss-target': '64px', '--ss-gap': '24px',
    '--ss-focus-ring': '4px', '--ss-contrast-min': '4.5', '--ss-max-line': '50ch', '--ss-h1-size': '2rem',
  },
} as const;

// docs/assets.md §4.1, except accent, accent-fg and the light focus colour: the 2026-12-21 design
// pass replaced the stock Material blue (#0b57d0 / #8ab4f8 / #0b1a33) with a deep teal. PROPOSED:
// assets.md §4.1 still lists the old values until docs-keeper applies the change. The contrast
// floors below are unchanged and are what keeps any accent honest.
const PALETTE = {
  light: {
    '--ss-bg': '#ffffff', '--ss-fg': '#1a1d21', '--ss-muted': '#4a5260', '--ss-accent': '#0b5f75',
    '--ss-accent-fg': '#ffffff', '--ss-danger': '#b3261e', '--ss-success': '#146c2e',
    '--ss-focus-color': '#0b5f75', '--ss-border': '#6b7280',
  },
  dark: {
    '--ss-bg': '#121417', '--ss-fg': '#f2f4f7', '--ss-muted': '#b8c0cc', '--ss-accent': '#7cc4dc',
    '--ss-accent-fg': '#06222d', '--ss-danger': '#f2b8b5', '--ss-success': '#a6d9b0',
    '--ss-focus-color': '#ffd54f', '--ss-border': '#9ca3af',
  },
} as const;

function luminance(hex: string): number {
  const channel = (start: number): number => {
    const c = parseInt(hex.slice(start, start + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined) return 0;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/**
 * A mode block with the visitor's text scale put in (NEW-31a, D-49). The scale is absolute, relative to 1rem (the preset's x: 1.125 IS the large
 * modes' 18 px base), so text = max(the mode's base, 1rem x scale) and the h1 = its table size x max(1, scale / the mode's own ratio). Never below the
 * table. A block whose size tokens do not have exactly this shape throws, so a change of shape cannot slip past the figures below.
 */
const BASE_SHAPE = /^max\(([\d.]+)rem, calc\(1rem \* var\(--ss-text-scale, 1\)\)\)$/;
const H1_SHAPE = /^calc\(([\d.]+)rem \* max\(1, var\(--ss-text-scale, 1\) \/ var\(--ss-mode-scale\)\)\)$/;
const rem = (n: number): string => `${Number(n.toFixed(6))}rem`;

function atScale(block: Record<string, string>, scale: number): Record<string, string> {
  const base = BASE_SHAPE.exec(block['--ss-text-base'] ?? '');
  const h1 = H1_SHAPE.exec(block['--ss-h1-size'] ?? '');
  const ratio = Number.parseFloat(block['--ss-mode-scale'] ?? 'NaN');
  if (base === null || h1 === null || Number.isNaN(ratio)) throw new Error('--ss-text-base, --ss-h1-size or --ss-mode-scale has an unexpected shape');
  return {
    ...Object.fromEntries(Object.entries(block).filter(([name]) => name !== '--ss-mode-scale')),
    '--ss-text-base': rem(Math.max(Number(base[1]), scale)),
    '--ss-h1-size': rem(Number(h1[1]) * Math.max(1, scale / ratio)),
  };
}

const px = (value: string | undefined): number => Number.parseFloat(value ?? 'NaN') * 16;

describe('tokens.css modes (config-and-thresholds.md §5)', () => {
  for (const [mode, expected] of Object.entries(MODES)) {
    const block = tokensOf(`[data-ss-mode="${mode}"]`);
    const base = Number.parseFloat(expected['--ss-text-base']);
    const h1 = Number.parseFloat(expected['--ss-h1-size']);

    it(`${mode} block matches the table exactly at text scale 1`, () => {
      expect(atScale(block, 1)).toEqual(expected);
    });

    it(`${mode}: the ratio is declared beside the base and is the base over 1rem, so no number is invented`, () => {
      expect(Number.parseFloat(block['--ss-mode-scale'] ?? 'NaN')).toBe(base);
    });

    // A scale below the base (a page with no scale reads 1; a damaged profile is clamped to 1 by derive) never shrinks anything.
    for (const scale of [0.5, 1, 1.25, 1.5, 2]) {
      it(`${mode} at text scale ${scale}: text = max(base, ${scale}rem), h1 = table x max(1, ${scale} / ${base}); nothing else moves`, () => {
        expect(atScale(block, scale)).toEqual({
          ...expected, '--ss-text-base': rem(Math.max(base, scale)), '--ss-h1-size': rem(h1 * Math.max(1, scale / base)),
        });
      });
    }
  }

  it('the figures the personas see, in px: lean 16, large-simple 18, one-step 18, bright-sun 20, low-vision-zoom 24, and never below the mode base', () => {
    const at = (mode: string, scale: number): number => px(atScale(tokensOf(`[data-ss-mode="${mode}"]`), scale)['--ss-text-base']);
    expect(at('lean', 1)).toBe(16); // keyboard-fast, screen-reader
    expect(at('large-simple', 1.125)).toBe(18); // large-simple preset: its own base, not 18 x 1.125
    expect(at('one-step', 1.125)).toBe(18); // one-step preset
    expect(at('large-simple', 1.25)).toBe(20); // bright-sun
    expect(at('lean', 1.5)).toBe(24); // low-vision-zoom
    expect(at('large-simple', 1)).toBe(18); // a page with no scale in a large mode
  });

  it('lean is also the default on :root', () => {
    expect(atScale(tokensOf(':root'), 1)).toMatchObject(MODES.lean);
  });
});

describe('tokens.css palette (assets.md §4.1, §4B)', () => {
  it('light and dark equal the documented hex values', () => {
    expect(pickColours(tokensOf('[data-ss-theme="light"]'))).toEqual(PALETTE.light);
    expect(pickColours(tokensOf('[data-ss-theme="dark"]'))).toEqual(PALETTE.dark);
  });

  it('OS dark preference (no explicit theme) uses exactly the dark palette', () => {
    const os = tokensOf(':root:not([data-ss-theme])', '@media (prefers-color-scheme: dark)');
    expect(pickColours(os)).toEqual(PALETTE.dark);
  });

  const themes = {
    light: { all: tokensOf('[data-ss-theme="light"]'), floor: 4.5 },
    dark: { all: tokensOf('[data-ss-theme="dark"]'), floor: 4.5 },
    'high-contrast': { all: tokensOf('[data-ss-theme="high-contrast"]'), floor: 7 },
  };
  for (const [theme, { all, floor }] of Object.entries(themes)) {
    it(`${theme}: text pairs >= ${floor}:1, focus ring and borders >= 3:1 (WCAG 1.4.3, 1.4.6, 1.4.11)`, () => {
      const bg = all['--ss-bg'];
      for (const name of ['--ss-fg', '--ss-muted', '--ss-accent', '--ss-danger', '--ss-success']) {
        expect(contrast(all[name], bg), name).toBeGreaterThanOrEqual(floor);
      }
      expect(contrast(all['--ss-accent-fg'], all['--ss-accent']), 'accent-fg on accent').toBeGreaterThanOrEqual(floor);
      expect(contrast(all['--ss-focus-color'], bg), 'focus ring').toBeGreaterThanOrEqual(3);
      expect(contrast(all['--ss-border'], bg), 'border').toBeGreaterThanOrEqual(3);
    });
  }

  it('high-contrast: 2 px borders, 4 px ring, 7:1 token (assets.md §4B, config §5)', () => {
    expect(tokensOf('[data-ss-theme="high-contrast"]')).toMatchObject({
      '--ss-border-width': '2px', '--ss-focus-ring': '4px', '--ss-contrast-min': '7',
    });
  });

  // T-241 (b6b, 2026-12-25; accessibility.md §9A "Contrast: 7:1 (1.4.6 AAA), high contrast preset"): the chain is preset, then derived contrast,
  // then the root's data-ss-theme (shell/modes.ts applyTokens, tested in test/shell/modes.test.ts), then the palette above held at >= 7:1.
  const derived = (preset: string): string => derive({ v: 1, preset: preset as PresetId, needs: {}, updated: '1970-01-01' }).tokens.contrast;
  it('the two high-contrast presets ask for the 7:1 palette, and no mode preset does', () => {
    expect(['high-contrast', 'bright-sun'].map(derived)).toEqual(['high', 'high']);
    expect(Object.values(MODE_PRESET).map(derived)).toEqual(['normal', 'normal', 'normal']);
  });
});

describe('tokens.css shared, forced colours, motion', () => {
  it('font stack is assets.md §4.2; radius is inside the 8-12 px range; default border 1 px; button padding 24 px', () => {
    expect(tokensOf(':root')).toMatchObject({
      '--ss-font': 'system-ui, -apple-system, "segoe ui", roboto, "noto sans", "noto sans devanagari", "nirmala ui", sans-serif',
      '--ss-radius': '8px',
      '--ss-border-width': '1px',
      '--ss-button-pad-inline': '24px', // assets.md §9A button: Content + 24 px padding
    });
  });

  it('forced colours: every colour token is a system colour; focus ring is Highlight', () => {
    const forced = rules.find((r) => r.media === '@media (forced-colors: active)');
    if (forced === undefined) throw new Error('tokens.css has no forced-colors block');
    expect(forced.selectors).toEqual([':root', ':root:not([data-ss-theme])', '[data-ss-theme]']);
    const system = new Set(['canvas', 'canvastext', 'highlight', 'linktext', 'buttontext']);
    const colours = pickColours(Object.fromEntries(forced.decls));
    for (const [name, value] of Object.entries(colours)) expect(system.has(value.toLowerCase()), name).toBe(true);
    expect(colours['--ss-focus-color']?.toLowerCase()).toBe('highlight');
  });

  it('layout ratios exist, are unitless where they scale a mode length, and live on :root only', () => {
    // PROPOSED by the 2026-12-21 design pass (screen.css, components-review.css, ss-choice-cards.css).
    expect(tokensOf(':root')).toMatchObject({
      '--ss-stack-ratio': '2',
      '--ss-step-up': '1.25',
      '--ss-h1-tracking': '-0.01em',
    });
    for (const mode of Object.keys(MODES)) {
      const own = tokensOf(`[data-ss-mode="${mode}"]`);
      expect(Object.keys(own).filter((n) => /ratio|step-up|tracking/.test(n)), mode).toEqual([]);
    }
  });

  it('reduced motion flips --ss-motion; default is full', () => {
    expect(tokensOf(':root')['--ss-motion']).toBe('full');
    expect(tokensOf(':root', '@media (prefers-reduced-motion: reduce)')['--ss-motion']).toBe('reduced');
  });
});

describe('components.css hygiene', () => {
  it('uses no literal colours and never removes the focus outline (WCAG 2.4.7)', () => {
    expect(componentsCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(componentsCss).not.toMatch(/outline\s*:\s*(none|0)\b/);
  });

  it('every var(--ss-*) it reads is defined in tokens.css', () => {
    const defined = new Set(rules.flatMap((r) => [...r.decls.keys()]));
    const used = new Set([...componentsCss.matchAll(/var\((--ss-[a-z0-9-]+)/g)].map((m) => m[1] ?? ''));
    expect([...used].filter((name) => !defined.has(name))).toEqual([]);
  });
});
