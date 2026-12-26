/**
 * T-246: the visual direction as checks (assets.md §4.3, design-doc §20): calm, borders over shadows, one accent, a token for everything.
 * It was "a design judgement, no check". These read every stylesheet catalog.css ships (tokens.css included) and fail with the file,
 * the selector and the property, so a new rule that breaks the direction is caught the day it is written. The contrast of each colour
 * pair in every theme is already pinned in tokens.test.ts; this file is about what the CSS does with the tokens.
 * Each rule also runs on one bad line of its own (a negative control), so a checker that stopped finding anything would fail here.
 */
import { describe, expect, it } from 'vitest';
import {
  colourProblems, depthProblems, fontSizeProblems, loadSheets, motionProblems, radiusProblems, sheetNames, statusFillProblems, usedTokens,
} from './css-scan';
import type { Decl } from './css-scan';

const sheets = loadSheets();
const decls: readonly Decl[] = sheets.flatMap((s) => s.decls);
const where = (d: Decl): string => `${d.file}  ${d.selector}  { ${d.prop}: ${d.value} }  [${d.media === '' ? 'always' : d.media}]`;
const report = (rule: (d: Decl) => string[]): string[] => decls.flatMap((d) => rule(d).map((p) => `${p}: ${where(d)}`));
const line = (prop: string, value: string, media = ''): Decl => ({ file: 'sample.css', selector: '.x', media, prop, value });

describe('the stylesheets that ship', () => {
  it('catalog.css names tokens.css first and every sheet has rules', () => {
    const names = sheetNames();
    expect(names[0]).toBe('tokens.css');
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const s of sheets) expect(s.decls.length, `${s.file} has declarations`).toBeGreaterThan(0);
  });
});

describe('borders over shadows: nothing in the catalog draws depth', () => {
  it('no blur, drop shadow, gradient or image anywhere; the only shadow is an inset ring or dot', () => {
    expect(report(depthProblems)).toEqual([]);
  });

  it('the inset ring is used by the two radio marks and nowhere else', () => {
    const files = new Set(decls.filter((d) => d.prop === 'box-shadow').map((d) => d.file));
    expect([...files].sort()).toEqual(['ss-choice-list.css', 'ss-mode-switch.css']);
  });

  it('negative control: the usual card shadow, a text shadow, a gradient and a blur are all found', () => {
    expect(depthProblems(line('box-shadow', '0 2px 8px rgb(0 0 0 / 0.1)'))).not.toEqual([]);
    expect(depthProblems(line('box-shadow', 'inset 0 0 0 2px var(--ss-fg), 0 4px 12px var(--ss-fg)'))).not.toEqual([]);
    expect(depthProblems(line('text-shadow', '0 1px 0 var(--ss-bg)'))).not.toEqual([]);
    expect(depthProblems(line('background', 'linear-gradient(var(--ss-bg), var(--ss-fg))'))).not.toEqual([]);
    expect(depthProblems(line('backdrop-filter', 'blur(4px)'))).not.toEqual([]);
    expect(depthProblems(line('box-shadow', 'inset 0 0 0 0.2em var(--ss-bg)'))).toEqual([]);
  });
});

describe('calm: nothing moves on its own, and motion that ever arrives is gated', () => {
  it('no transition, animation, smooth scroll or moving transform outside prefers-reduced-motion: no-preference', () => {
    expect(report(motionProblems)).toEqual([]);
  });

  it('no keyframes are defined: a future animation is added here on purpose, with its reduced-motion twin', () => {
    expect(sheets.flatMap((s) => s.atRules.filter((a) => a.startsWith('@keyframes')).map((a) => `${s.file} ${a}`))).toEqual([]);
  });

  it('the motion token says "reduced" when the system asks, for anything that later reads it', () => {
    const motion = decls.filter((d) => d.prop === '--ss-motion').map((d) => [d.media, d.value]);
    expect(motion).toEqual([['', 'full'], ['@media (prefers-reduced-motion: reduce)', 'reduced']]);
  });

  it('negative control: a transition, an animation and a slide are found; a gated one and a fixed turn are not', () => {
    expect(motionProblems(line('transition', 'all 0.2s ease'))).not.toEqual([]);
    expect(motionProblems(line('animation', 'fade 0.3s'))).not.toEqual([]);
    expect(motionProblems(line('scroll-behavior', 'smooth'))).not.toEqual([]);
    expect(motionProblems(line('transform', 'translateY(-4px)'))).not.toEqual([]);
    expect(motionProblems(line('transition', 'opacity 0.2s', '@media (prefers-reduced-motion: no-preference)'))).toEqual([]);
    expect(motionProblems(line('transform', 'rotate(45deg)'))).toEqual([]);
  });
});

describe('one accent, and every colour is a token', () => {
  const tokenSheet = sheets.find((s) => s.file === 'tokens.css');
  // The shell writes this one on the mode element (shell/modes.ts applyLook): no stylesheet defines it, so every read must carry the fallback 1 (NEW-31).
  const FROM_SHELL = ['--ss-text-scale'];
  const defined = new Set([...decls.filter((d) => d.file === 'tokens.css' && d.prop.startsWith('--')).map((d) => d.prop), ...FROM_SHELL]);
  const COLOUR_TOKENS = ['--ss-accent', '--ss-accent-fg', '--ss-bg', '--ss-border', '--ss-danger', '--ss-fg', '--ss-focus-color', '--ss-muted', '--ss-success'];

  it('the palette is nine tokens: two neutrals and their ink, one accent and its ink, two statuses, the border and the focus colour', () => {
    const literal = (v: string): boolean => /^#[0-9a-f]{3,8}$/i.test(v) || /^(Canvas|CanvasText|LinkText|ButtonText|Highlight)$/.test(v);
    const names = new Set((tokenSheet?.decls ?? []).filter((d) => d.prop.startsWith('--') && literal(d.value)).map((d) => d.prop));
    expect([...names].sort()).toEqual(COLOUR_TOKENS);
  });

  it('outside tokens.css no colour is written in full: tokens, color-mix of tokens, and system colours in forced colours only', () => {
    expect(report(colourProblems)).toEqual([]);
  });

  it('every token a rule reads is defined in tokens.css (a typo would silently drop the rule)', () => {
    const unknown = decls.flatMap((d) => usedTokens(d.value).filter((t) => !defined.has(t)).map((t) => `${t}: ${where(d)}`));
    expect(unknown).toEqual([]);
  });

  it('the visitor\'s text scale is read in the six size tokens and nowhere else, and every read carries the fallback 1', () => {
    const reads = decls.filter((d) => d.value.includes('--ss-text-scale'));
    expect(reads.map((d) => d.prop).sort()).toEqual(['--ss-h1-size', '--ss-h1-size', '--ss-h1-size', '--ss-text-base', '--ss-text-base', '--ss-text-base']);
    for (const d of reads) {
      const uses = [...d.value.matchAll(/var\(--ss-text-scale([^)]*)\)/g)];
      expect(uses.length, where(d)).toBeGreaterThan(0);
      for (const m of uses) expect(m[1], where(d)).toBe(', 1');
    }
  });

  it('danger and success colour text and borders, never a surface', () => {
    expect(report(statusFillProblems)).toEqual([]);
  });

  it('the accent fills a surface in six stylesheets only: the primary button, and the small marks (radio dot, check, target, chart bar)', () => {
    const fills = decls.filter((d) => /^(background|background-color|fill)$/.test(d.prop) && /var\(--ss-accent\)/.test(d.value));
    expect([...new Set(fills.map((d) => d.file))].sort()).toEqual([
      'components.css', 'ss-calibrate.css', 'ss-chart.css', 'ss-choice-list.css', 'ss-mode-switch.css', 'ss-preferences.css',
    ]);
    const buttons = fills.filter((d) => d.file === 'components.css');
    expect(buttons.length).toBeGreaterThan(0);
    for (const d of buttons) expect(d.selector, 'in components.css only the primary button is filled').toMatch(/^ss-button\[variant="primary"\]/);
  });

  it('negative control: a literal colour, a colour function, a named colour and a filled status are found', () => {
    expect(colourProblems(line('color', '#0b5f75'))).not.toEqual([]);
    expect(colourProblems(line('background', 'rgb(0 0 0 / 0.4)'))).not.toEqual([]);
    expect(colourProblems(line('border', '1px solid red'))).not.toEqual([]);
    expect(colourProblems(line('background', 'color-mix(in srgb, red 40%, var(--ss-bg))'))).not.toEqual([]);
    expect(colourProblems(line('color', 'CanvasText'))).not.toEqual([]);
    expect(colourProblems(line('color', 'CanvasText', '@media (forced-colors: active)'))).toEqual([]);
    expect(colourProblems(line('background', 'color-mix(in srgb, var(--ss-fg) 55%, transparent)'))).toEqual([]);
    expect(colourProblems(line('border', 'calc(var(--ss-border-width) * 2) solid var(--ss-border)'))).toEqual([]);
    expect(statusFillProblems(line('background', 'var(--ss-danger)'))).not.toEqual([]);
    expect(statusFillProblems(line('border', '3px solid var(--ss-danger)'))).toEqual([]);
  });
});

describe('shape and type', () => {
  it('the corner token is 8 to 12 px, and every corner uses it (or is a circle)', () => {
    const radius = decls.find((d) => d.file === 'tokens.css' && d.prop === '--ss-radius');
    const px = Number.parseFloat(radius?.value ?? 'NaN');
    expect(radius?.value).toMatch(/px$/);
    expect(px).toBeGreaterThanOrEqual(8);
    expect(px).toBeLessThanOrEqual(12);
    expect(report(radiusProblems)).toEqual([]);
  });

  it('text sizes are relative, so the person\'s own size setting and zoom reach them', () => {
    expect(report(fontSizeProblems)).toEqual([]);
  });

  it('negative control: a 24 px corner and a 14 px font are found', () => {
    expect(radiusProblems(line('border-radius', '24px'))).not.toEqual([]);
    expect(radiusProblems(line('border-radius', 'var(--ss-radius)'))).toEqual([]);
    expect(fontSizeProblems(line('font-size', '14px'))).not.toEqual([]);
    expect(fontSizeProblems(line('font-size', '0.8125rem'))).toEqual([]);
  });

  it('no web font is loaded: the stack is the system fonts, so nothing is fetched and nothing flashes', () => {
    expect(sheets.flatMap((s) => s.atRules.filter((a) => a.startsWith('@font-face')).map(() => s.file))).toEqual([]);
    const font = decls.find((d) => d.file === 'tokens.css' && d.prop === '--ss-font');
    expect(font?.value).toMatch(/^system-ui,/);
    expect(font?.value).not.toMatch(/url\(|https?:/);
  });
});
