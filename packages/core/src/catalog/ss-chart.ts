/**
 * <ss-chart [caption] [summary] [category]> with the `data` property.
 *
 * Contract: docs/accessibility.md §5.12. Light DOM. Inside one <figure>, in this order:
 *   1. the text summary (the caller's `summary`, else a sentence made from the highest and the lowest value only),
 *   2. the drawing: bars in SVG, hidden from assistive technology (aria-hidden), with every value written beside its bar,
 *   3. the data table (<caption>, <th scope>), which holds every number.
 * A reader of the page gets 1 and 3; the drawing is a help for the eye, never the only carrier of a fact.
 *
 *  - `data` is { labels: string[], series: [{ name, values: number[] }] } (the CRUSE chart fields). Anything else, or
 *    nothing at all, shows the "no data" sentence and no drawing. Assign `data` to render; assigning again re-renders.
 *  - Attributes are already-resolved copy: `caption` names the chart and the table, `summary` replaces the generated
 *    sentence, `category` heads the first table column. A missing one falls back to a copy key (catalog-copy.ts).
 *  - Colour never carries meaning: series differ by fill pattern and by their name in the row text.
 *  - No motion: nothing here animates, so prefers-reduced-motion has nothing to switch off.
 *
 * R4: nodes come from createElement / createElementNS / textContent only.
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { buildTable, buildVisual, generatedSummary, hasPoints, readChartData } from './chart-parts';
import type { ChartModel } from './chart-parts';

export type { ChartModel, ChartSeries } from './chart-parts';

let instances = 0;

export class SsChart extends HTMLElement {
  static readonly observedAttributes = ['caption', 'summary', 'category'];

  #model: ChartModel = readChartData(undefined);
  #stopWatching: (() => void) | null = null;
  readonly #idBase = `ss-chart-${(instances += 1)}`;

  get data(): ChartModel {
    return this.#model;
  }
  set data(next: unknown) {
    this.#model = readChartData(next);
    if (this.isConnected) this.#draw();
  }

  connectedCallback(): void {
    this.#draw();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#draw()); // the generated sentence and the fallback words
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#draw();
  }

  #draw(): void {
    const model = this.#model;
    const figure = document.createElement('figure');
    figure.className = 'ss-chart-figure';
    const caption = this.getAttribute('caption') ?? '';
    if (caption !== '') {
      const title = document.createElement('figcaption');
      title.textContent = caption;
      figure.append(title);
    }
    const summary = document.createElement('p');
    summary.className = 'ss-chart-summary';
    const given = this.getAttribute('summary') ?? '';
    summary.textContent = given !== '' ? given : generatedSummary(model);
    figure.append(summary);
    if (hasPoints(model)) {
      const tableCaption = caption !== '' ? caption : copyText('chart.table.caption');
      const category = this.getAttribute('category') ?? '';
      figure.append(
        buildVisual(model, this.#idBase),
        buildTable(model, tableCaption, category !== '' ? category : copyText('chart.table.category')),
      );
    }
    this.replaceChildren(figure);
  }
}

export function defineSsChart(): void {
  if (!customElements.get('ss-chart')) customElements.define('ss-chart', SsChart);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-chart': SsChart;
  }
}
