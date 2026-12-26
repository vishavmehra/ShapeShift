// A small reader for the catalog's stylesheets and the rules the visual direction asks of them (T-246; assets.md §4.3, design-doc §20).
// The tests in visual-direction.test.ts call these on the real files and, as negative controls, on a bad line each. Not a CSS engine:
// the catalog has no nesting, so a block is either an at-rule wrapper (@media, @supports) or a rule with plain declarations.
import { readFileSync } from 'node:fs';

export interface Decl {
  readonly file: string;
  readonly selector: string;
  /** The at-rules around the rule, outermost first, joined with " and ". Empty at the top level. */
  readonly media: string;
  readonly prop: string;
  readonly value: string;
}

export interface Sheet {
  readonly file: string;
  readonly decls: readonly Decl[];
  readonly atRules: readonly string[];
}

const CATALOG = new URL('../../src/catalog/', import.meta.url);
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const read = (name: string): string => readFileSync(new URL(name, CATALOG), 'utf8');

/** The stylesheets catalog.css pulls in, in its order (tokens first): what ships is what is checked. */
export function sheetNames(): string[] {
  return [...read('catalog.css').matchAll(/@import\s+"\.\/([a-z0-9-]+\.css)"/g)].map((m) => m[1] as string);
}

/** Splits a declaration block on `;` outside brackets and quotes. */
function splitDecls(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of body) {
    if (quote !== '') {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (ch === ';' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseSheet(file: string, css: string): Sheet {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const stack: { prelude: string; at: boolean; bodyStart: number }[] = [];
  const decls: Decl[] = [];
  const atRules: string[] = [];
  let last = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '{') {
      const prelude = squash(src.slice(last, i));
      const at = prelude.startsWith('@');
      if (at) atRules.push(prelude);
      stack.push({ prelude, at, bodyStart: i + 1 });
      last = i + 1;
    } else if (ch === '}') {
      const top = stack.pop();
      if (top !== undefined && !top.at) {
        const media = stack.filter((s) => s.at).map((s) => s.prelude).join(' and ');
        for (const part of splitDecls(src.slice(top.bodyStart, i))) {
          const colon = part.indexOf(':');
          const prop = colon < 0 ? '' : part.slice(0, colon).trim();
          if (prop !== '') decls.push({ file, selector: top.prelude, media, prop, value: squash(part.slice(colon + 1)) });
        }
      }
      last = i + 1;
    } else if (ch === ';') {
      last = i + 1;
    }
  }
  return { file, decls, atRules };
}

export const loadSheets = (): Sheet[] => sheetNames().map((name) => parseSheet(name, read(name)));

// ---------------------------------------------------------------------------------------------------------------------------------
// The rules. Each returns what is wrong with ONE declaration, as short sentences; an empty list means it passes.

/** Where the colour of a thing is written. Everything here must come from the tokens (or a system colour in forced colours). */
export const COLOUR_PROP = /^(color|accent-color|caret-color|fill|stroke|background(-color)?|border|border-(block|inline)-(start|end)|border-color|outline|outline-color|text-decoration|text-decoration-color|box-shadow)$/;

const KEYWORDS = new Set([
  'solid', 'dashed', 'dotted', 'double', 'none', 'inset', 'underline', 'transparent', 'currentcolor', 'inherit', 'initial', 'unset',
  'calc', 'color-mix', 'in', 'srgb',
]);
export const SYSTEM_COLOURS = new Set(['canvas', 'canvastext', 'linktext', 'buttontext', 'buttonface', 'highlight', 'highlighttext', 'graytext']);
const OPERATORS = new Set(['*', '/', '+', '-']);
const NUMBER = /^-?\d*\.?\d+(px|rem|em|ch|%|fr|deg)?$/;

/** What is left of a colour-bearing value once the tokens, numbers and known keywords are taken out: a literal colour, a function, a typo. */
export function strayWords(value: string): string[] {
  const rest = value.replace(/var\(\s*--[a-z0-9-]+\s*(,[^)]*)?\)/gi, ' ').replace(/[(),]/g, ' ');
  return rest
    .split(/\s+/)
    .filter((t) => t !== '' && !KEYWORDS.has(t.toLowerCase()) && !SYSTEM_COLOURS.has(t.toLowerCase()) && !OPERATORS.has(t) && !NUMBER.test(t));
}

export const usesSystemColour = (value: string): boolean => value.split(/[\s(),]+/).some((t) => SYSTEM_COLOURS.has(t.toLowerCase()));

const topLevelComma = (value: string): boolean => {
  let depth = 0;
  for (const ch of value) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
};

/** Borders over shadows: no depth. The one shadow allowed draws a ring or a dot (inset, no offset, no blur, one layer): a border by other means. */
export function depthProblems(d: Pick<Decl, 'prop' | 'value'>): string[] {
  const out: string[] = [];
  if (/^(text-shadow|backdrop-filter|filter)$/.test(d.prop)) out.push(`${d.prop} gives depth or blur`);
  if (/gradient\(|drop-shadow\(|url\(/.test(d.value)) out.push(`${d.prop} paints a gradient, a drop shadow or an image`);
  if (d.prop === 'box-shadow' && !(/^inset 0 0 0 /.test(d.value) && !topLevelComma(d.value))) out.push('box-shadow is not an inset ring (inset 0 0 0 <spread>)');
  return out;
}

/** Calm: nothing moves on its own. A transition or animation may only sit inside prefers-reduced-motion: no-preference; a transform may only be a fixed turn. */
export function motionProblems(d: Pick<Decl, 'prop' | 'value' | 'media'>): string[] {
  const gated = /prefers-reduced-motion:\s*no-preference/.test(d.media);
  const out: string[] = [];
  if (/^(transition|animation|will-change)/.test(d.prop) && !gated) out.push(`${d.prop} outside prefers-reduced-motion: no-preference`);
  if (d.prop === 'scroll-behavior' && d.value !== 'auto' && !gated) out.push('smooth scrolling outside prefers-reduced-motion: no-preference');
  if (d.prop === 'transform' && !/^rotate\(-?\d+deg\)$/.test(d.value)) out.push(`transform ${d.value} is not a fixed turn`);
  return out;
}

/** One accent, tokens only: no literal colour, no colour function but color-mix of tokens, no system colour outside forced colours. */
export function colourProblems(d: Pick<Decl, 'prop' | 'value' | 'media'>): string[] {
  if (!COLOUR_PROP.test(d.prop)) return [];
  const out: string[] = [];
  const stray = strayWords(d.value);
  if (stray.length > 0) out.push(`${d.prop} has a literal colour or unknown word: ${stray.join(' ')}`);
  if (usesSystemColour(d.value) && !/forced-colors:\s*active/.test(d.media)) out.push(`${d.prop} uses a system colour outside forced colours`);
  return out;
}

/** Danger and success colour text and borders, never a surface: they always come with an icon and words (assets.md §4.1). */
export function statusFillProblems(d: Pick<Decl, 'prop' | 'value'>): string[] {
  if (!/--ss-(danger|success)\b/.test(d.value)) return [];
  return /^(color|border|border-(block|inline)-(start|end)|border-color|outline|outline-color)$/.test(d.prop) ? [] : [`${d.prop} fills with a status colour`];
}

/** Corners come from one token (assets.md §4.3 8 to 12 px), or a circle, or square. */
export function radiusProblems(d: Pick<Decl, 'prop' | 'value'>): string[] {
  if (d.prop !== 'border-radius') return [];
  return /^(var\(--ss-radius\)|calc\(var\(--ss-radius\) \/ \d+\)|50%|0)$/.test(d.value) ? [] : [`border-radius ${d.value} is not the radius token`];
}

/** Text sizes stay relative so the person's own size setting and zoom reach them. */
export function fontSizeProblems(d: Pick<Decl, 'prop' | 'value'>): string[] {
  return d.prop === 'font-size' && /\d\s*px\b/.test(d.value) ? [`font-size ${d.value} is fixed in px`] : [];
}

export const usedTokens = (value: string): string[] => [...value.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1] as string);
