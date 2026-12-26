/**
 * Builders for <ss-chart> (docs/accessibility.md §5.12, api-contracts.md §10H): reading the data a peer or a
 * caller hands in, the generated summary, the drawing, and the data table. Light DOM; every node comes from
 * createElement / createElementNS and textContent only (R4). The caller owns the order: summary, drawing, table.
 *
 *  - Data is untrusted (a peer may send it): anything that is not a finite number is "no value", never drawn,
 *    never guessed. A bar is as long as its value over the largest value; a value below zero or a missing one
 *    draws no bar, and the table still shows the real number.
 *  - Colour never carries the meaning: each series has its own fill pattern AND its name in the row text, and the
 *    value is written next to every bar.
 */
import { catalogLocale, copyText } from './catalog-copy';

export interface ChartSeries {
  readonly name: string;
  /** One entry per category; `undefined` is "no value". */
  readonly values: readonly (number | undefined)[];
}

export interface ChartModel {
  readonly labels: readonly string[];
  readonly series: readonly ChartSeries[];
  /** Number of categories: the longer of the labels and the longest series. */
  readonly count: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/* Drawing geometry, not a tunable: the tile of a fill pattern in px and the full width of a bar in percent. */
const TILE = 8;
const FULL = 100;

type Base = 'accent' | 'fg';
type Mark = 'none' | 'stripe' | 'dot' | 'cross';
interface Look {
  readonly base: Base;
  readonly mark: Mark;
}
/** Solid, stripes, dots, crosses on two bases. More series than looks reuse a look; the row text still names each series. */
const LOOKS: readonly Look[] = [
  { base: 'accent', mark: 'none' },
  { base: 'fg', mark: 'stripe' },
  { base: 'accent', mark: 'dot' },
  { base: 'fg', mark: 'cross' },
];
const FIRST_LOOK: Look = { base: 'accent', mark: 'none' };
const lookOf = (series: number): Look => LOOKS[series % LOOKS.length] ?? FIRST_LOOK;

const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? (v as readonly unknown[]) : []);
const record = (v: unknown): Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null ? (v as Readonly<Record<string, unknown>>) : {};
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads `{ labels: string[], series: [{ name, values: number[] }] }` (the CRUSE chart fields); never throws. */
export function readChartData(input: unknown): ChartModel {
  const rec = record(input);
  const labels = list(rec['labels']).map(text);
  const series = list(rec['series']).map((s) => {
    const r = record(s);
    return { name: text(r['name']), values: list(r['values']).map((v) => (finite(v) ? v : undefined)) };
  });
  const count = series.reduce((n, s) => Math.max(n, s.values.length), labels.length);
  return { labels, series, count };
}

export const hasPoints = (model: ChartModel): boolean => model.series.some((s) => s.values.some((v) => v !== undefined));

const labelOf = (model: ChartModel, i: number): string => {
  const label = model.labels[i];
  return label === undefined || label === '' ? String(i + 1) : label;
};
const nameOf = (s: ChartSeries): string => (s.name === '' ? copyText('chart.series.default') : s.name);
const shown = (v: number | undefined): string =>
  v === undefined ? copyText('chart.value.missing') : new Intl.NumberFormat(catalogLocale()).format(v);

interface Point {
  readonly label: string;
  readonly value: number;
}

/** The sentence used when the caller gave no summary: the highest and the lowest value only, nothing inferred. */
export function generatedSummary(model: ChartModel): string {
  let high: Point | undefined;
  let low: Point | undefined;
  let points = 0;
  for (const s of model.series) {
    for (let i = 0; i < s.values.length; i += 1) {
      const value = s.values[i];
      if (value === undefined) continue;
      points += 1;
      const point = { label: labelOf(model, i), value };
      if (high === undefined || value > high.value) high = point;
      if (low === undefined || value < low.value) low = point;
    }
  }
  if (high === undefined || low === undefined) return copyText('chart.empty');
  const pair = (p: Point): string => copyText('chart.pair', [p.label, shown(p.value)]);
  if (points === 1) return copyText('chart.summary.single', [pair(high)]);
  return `${copyText('chart.summary.high', [pair(high)])} ${copyText('chart.summary.low', [pair(low)])}`;
}

function svg(name: string, attrs: Readonly<Record<string, string>> = {}): SVGElement {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function pattern(id: string, look: Look): SVGElement {
  const tile = String(TILE);
  const half = String(TILE / 2);
  const p = svg('pattern', { id, width: tile, height: tile, patternUnits: 'userSpaceOnUse' });
  p.append(svg('rect', { width: tile, height: tile, class: `ss-chart-fill-${look.base}` }));
  if (look.mark === 'stripe' || look.mark === 'cross') p.append(svg('path', { d: `M0 ${tile} L${tile} 0`, class: 'ss-chart-mark' }));
  if (look.mark === 'cross') p.append(svg('path', { d: `M0 0 L${tile} ${tile}`, class: 'ss-chart-mark' }));
  if (look.mark === 'dot') p.append(svg('circle', { cx: half, cy: half, r: String(TILE / 4), class: 'ss-chart-dot' }));
  return p;
}

function bar(s: ChartSeries, i: number, top: number, fill: string): SVGElement {
  const value = s.values[i];
  const pct = value !== undefined && value > 0 && top > 0 ? (value / top) * FULL : 0;
  const node = svg('svg', { class: 'ss-chart-bar', 'aria-hidden': 'true', focusable: 'false' });
  node.append(svg('rect', { class: 'ss-chart-track', width: `${FULL}%`, height: `${FULL}%` }));
  node.append(svg('rect', { class: 'ss-chart-bar-rect', width: `${pct}%`, height: `${FULL}%`, fill }));
  return node;
}

/** The drawing: one group per category, one bar per series, the value written beside it. Hidden from AT (the table says it). */
export function buildVisual(model: ChartModel, idBase: string): HTMLElement {
  const root = document.createElement('div');
  root.className = 'ss-chart-visual';
  root.setAttribute('aria-hidden', 'true');
  const defs = svg('svg', { class: 'ss-chart-defs', 'aria-hidden': 'true', focusable: 'false' });
  const used = Math.min(model.series.length, LOOKS.length);
  for (let k = 0; k < used; k += 1) defs.append(pattern(`${idBase}-${k}`, lookOf(k)));
  root.append(defs);
  const top = model.series.reduce((m, s) => s.values.reduce<number>((n, v) => (v !== undefined && v > n ? v : n), m), 0);
  const several = model.series.length > 1;
  for (let i = 0; i < model.count; i += 1) {
    const group = document.createElement('div');
    group.className = 'ss-chart-group';
    const label = document.createElement('span');
    label.className = 'ss-chart-label';
    label.textContent = labelOf(model, i);
    group.append(label);
    model.series.forEach((s, k) => {
      const row = document.createElement('div');
      row.className = 'ss-chart-row';
      const value = document.createElement('span');
      value.className = 'ss-chart-value';
      value.textContent = several ? copyText('chart.pair', [nameOf(s), shown(s.values[i])]) : shown(s.values[i]);
      row.append(bar(s, i, top, `url(#${idBase}-${k % LOOKS.length})`), value);
      group.append(row);
    });
    root.append(group);
  }
  return root;
}

function cell(tag: 'th' | 'td', content: string, scope?: 'col' | 'row'): HTMLTableCellElement {
  const node = document.createElement(tag);
  if (scope !== undefined) node.scope = scope;
  node.textContent = content;
  return node;
}

/** The data table that follows the drawing: caption, column headers, one row per category. The real numbers live here. */
export function buildTable(model: ChartModel, caption: string, category: string): HTMLTableElement {
  const table = document.createElement('table');
  const cap = document.createElement('caption');
  cap.textContent = caption;
  const head = document.createElement('tr');
  head.append(cell('th', category, 'col'), ...model.series.map((s) => cell('th', nameOf(s), 'col')));
  const thead = document.createElement('thead');
  thead.append(head);
  const tbody = document.createElement('tbody');
  for (let i = 0; i < model.count; i += 1) {
    const tr = document.createElement('tr');
    tr.append(cell('th', labelOf(model, i), 'row'), ...model.series.map((s) => cell('td', shown(s.values[i]))));
    tbody.append(tr);
  }
  table.append(cap, thead, tbody);
  return table;
}
