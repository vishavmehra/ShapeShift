/**
 * Test-only bundle entry (never shipped): registers the catalog, bundles axe-core, and
 * exposes window.ssFixture so Playwright specs can mount nodes and run axe in the page.
 * Nodes are built with createElement/setAttribute/textContent only (R4).
 */
import axe from 'axe-core';
import { createIcon, ICON_NAMES } from '../../../src/catalog/icons';
import { registerCatalog } from '../../../src/catalog/register';
import { DATE_DEFAULT_WINDOW_DAYS } from '../../../src/config/thresholds';
import type { DialogRequest } from '../../../src/catalog/ss-dialog-presenter';

// config-and-thresholds.md §10B ANNOUNCE_MIN_GAP_MS. Test oracle: the engine passes
// T.ANNOUNCE_MIN_GAP_MS in production; packages/core/src/config/thresholds.ts does not exist yet.
registerCatalog({ announceMinGapMs: 250, dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS });

export interface FixtureSpec {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string>>;
  /** Assigned as properties after the attributes (structured data, for example ss-review groups). */
  readonly props?: Readonly<Record<string, unknown>>;
  readonly text?: string;
  readonly children?: readonly FixtureSpec[];
}

export interface AxeSummary {
  readonly violations: readonly string[];
  readonly incomplete: readonly string[];
}

export interface SsFixture {
  /** Replaces the contents of <main id="ss-fixture-root">. */
  mount(specs: readonly FixtureSpec[]): void;
  /** Count of click events that reached a (non-disabled) button inside the root. */
  clicks: number;
  runAxe(): Promise<AxeSummary>;
  /** Replaces the root with a heading and one row per icon: the icon, then its name as visible text. */
  showIcons(): void;
  /** Custom events recorded by listen(), as '<type>:<JSON detail>'. */
  events: string[];
  /** Records every <type> event that bubbles to the root into events. */
  listen(type: string): void;
  /** What every dialog started by present() resolved to, or 'error:<reason>' when it rejected. */
  decisions: string[];
  /** Starts the first <ss-dialog-presenter> in the root; the outcome lands in decisions. */
  present(request: DialogRequest): void;
}

declare global {
  interface Window {
    ssFixture: SsFixture;
  }
}

function build(spec: FixtureSpec): HTMLElement {
  const el = document.createElement(spec.tag);
  for (const [name, value] of Object.entries(spec.attrs ?? {})) el.setAttribute(name, value);
  Object.assign(el, spec.props);
  if (spec.text !== undefined) el.textContent = spec.text;
  for (const child of spec.children ?? []) el.append(build(child));
  return el;
}

function rootElement(): HTMLElement {
  const root = document.getElementById('ss-fixture-root');
  if (root === null) throw new Error('fixture root #ss-fixture-root is missing');
  return root;
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const summarise = (results: readonly axe.Result[]): string[] =>
  results.map((r) => `${r.id}: ${r.nodes.map((n) => String(n.target)).join(' | ')}`);

const fixture: SsFixture = {
  clicks: 0,
  decisions: [],
  showIcons() {
    const title = document.createElement('h1');
    title.textContent = 'Icons';
    rootElement().replaceChildren(
      title,
      ...ICON_NAMES.map((name) => {
        const row = document.createElement('p');
        row.setAttribute('data-icon', name);
        row.append(createIcon(name), ` ${name}`);
        return row;
      }),
    );
  },
  events: [],
  listen(type) {
    rootElement().addEventListener(type, (event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : null;
      fixture.events.push(`${type}:${JSON.stringify(detail)}`);
    });
  },
  present(request) {
    const presenter = rootElement().querySelector('ss-dialog-presenter');
    if (presenter === null) throw new Error('no <ss-dialog-presenter> mounted');
    presenter.present(request).then(
      (decision) => fixture.decisions.push(decision),
      (error: unknown) => fixture.decisions.push(`error:${error instanceof Error ? error.message : 'unknown'}`),
    );
  },
  mount(specs) {
    rootElement().replaceChildren(...specs.map(build));
  },
  async runAxe() {
    const results = await axe.run(document, { runOnly: { type: 'tag', values: AXE_TAGS } });
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
};

rootElement().addEventListener('click', (event) => {
  if (event.target instanceof HTMLButtonElement) fixture.clicks += 1;
});

window.ssFixture = fixture;
