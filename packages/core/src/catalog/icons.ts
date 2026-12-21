/**
 * The icon set (docs/assets.md §2, inventory A-01): 18 pictograms on a 24 px grid, 2 px
 * strokes, round caps and joins, painted with currentColor so every theme and forced colours
 * apply. Licence: Apache-2.0, drawn for this project from basic geometric primitives
 * (circles, rectangles, lines and arcs); no third-party icon data is copied (assets.md §8).
 *
 * This file is the single source. `icons.svg` (the A-01 sprite, <= 8 KB) is generated from
 * it by buildSprite(); icons.test.ts fails if the two drift. Components use createIcon(),
 * which builds a self-contained inline <svg> (no sprite to fetch or inject, so it works in
 * light DOM, over file:// and under a strict CSP).
 *
 * Rules (assets.md §2.2): an icon sits next to visible text and is aria-hidden; there are
 * no icon-only buttons; meaning never rests on the icon alone.
 */
export const ICON_PATHS = {
  check: 'M5 12.5 L10 17.5 L19 7',
  alert: 'M12 3 L22 20 H2 Z M12 9.5 V14 M12 17 V17.01',
  info: 'M3 12 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0 M12 11 V16.5 M12 7.5 V7.51',
  back: 'M19 12 H5 M11 6 L5 12 L11 18',
  help:
    'M3 12 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0 M9.5 9.5 a2.5 2.5 0 1 1 3.5 2.3 c-0.7 0.4 -1 0.9 -1 1.7 M12 17 V17.01',
  calendar: 'M5 5 H19 Q21 5 21 7 V19 Q21 21 19 21 H5 Q3 21 3 19 V7 Q3 5 5 5 Z M3 10 H21 M8 3 V7 M16 3 V7',
  people:
    'M6 8 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M3 20 V19 a4 4 0 0 1 4 -4 H11 a4 4 0 0 1 4 4 V20 M16 5.2 a3 3 0 0 1 0 5.6 M18 15.2 a4 4 0 0 1 3 3.8 V20',
  bed: 'M3 6 V18 M3 14 H21 V18 M11 14 V10 H19 Q21 10 21 12 V14 M6 11 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0',
  car: 'M3 17 V12 L5.5 7 H18.5 L21 12 V17 Z M3 12 H21 M7.5 14.5 V14.51 M16.5 14.5 V14.51 M7 17 V19 M17 17 V19',
  lock: 'M5 11 H19 V21 H5 Z M8 11 V7 a4 4 0 0 1 8 0 V11 M12 15 V17',
  share: 'M12 15 V3 M7.5 7.5 L12 3 L16.5 7.5 M5 12 V20 H19 V12',
  mic: 'M9 11 V6 a3 3 0 0 1 6 0 V11 a3 3 0 0 1 -6 0 Z M5 11 a7 7 0 0 0 14 0 M12 18 V22 M8 22 H16',
  speaker: 'M4 9 H8 L13 5 V19 L8 15 H4 Z M16.5 9 a4.5 4.5 0 0 1 0 6 M19 6.5 a8 8 0 0 1 0 11',
  head:
    'M8 8 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M6 21 V20 a5 5 0 0 1 5 -5 H13 a5 5 0 0 1 5 5 V21 M4 5 L2 8 L4 11 M20 5 L22 8 L20 11',
  undo: 'M9 5 L4 10 L9 15 M4 10 H15 a5 5 0 0 1 0 10 H11',
  external:
    'M14 4 H20 V10 M20 4 L11 13 M18 14 V19 a1 1 0 0 1 -1 1 H5 a1 1 0 0 1 -1 -1 V7 a1 1 0 0 1 1 -1 H10',
  eye: 'M2 12 C5 6.5 8.5 5 12 5 C15.5 5 19 6.5 22 12 C19 17.5 15.5 19 12 19 C8.5 19 5 17.5 2 12 Z M9.5 12 a2.5 2.5 0 1 0 5 0 a2.5 2.5 0 1 0 -5 0',
  settings:
    'M4 7 H6.5 M11.5 7 H20 M4 17 H12.5 M17.5 17 H20 M6.5 7 a2.5 2.5 0 1 0 5 0 a2.5 2.5 0 1 0 -5 0 M12.5 17 a2.5 2.5 0 1 0 5 0 a2.5 2.5 0 1 0 -5 0',
} as const;

export type IconName = keyof typeof ICON_PATHS;

export const ICON_NAMES = Object.keys(ICON_PATHS) as IconName[];

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Shared presentation attributes: one place, used by the inline icon and by the sprite. */
const STROKE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const;

/** An inline decorative icon. Size it with the `ss-icon` class (components-review.css). */
export function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ss-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [attr, value] of Object.entries(STROKE)) svg.setAttribute(attr, value);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  svg.append(path);
  return svg;
}

/** The exact text of icons.svg (A-01). Pure: icons.test.ts compares it with the file. */
export function buildSprite(): string {
  const attrs = Object.entries(STROKE)
    .map(([attr, value]) => `${attr}="${value}"`)
    .join(' ');
  const symbols = ICON_NAMES.map(
    (name) => `<symbol id="ss-icon-${name}" ${attrs}><path d="${ICON_PATHS[name]}"/></symbol>`,
  );
  return [
    '<!-- SHAPESHIFT icon sprite (assets.md A-01). Licence: Apache-2.0. Drawn for this project.',
    '     Generated from icons.ts by buildSprite(); edit icons.ts, not this file. -->',
    '<svg xmlns="http://www.w3.org/2000/svg" hidden>',
    ...symbols,
    '</svg>',
    '',
  ].join('\n');
}
