/**
 * Test-only bundle entry (never shipped): registers the catalog, bundles axe-core, and
 * exposes window.ssFixture so Playwright specs can mount nodes and run axe in the page.
 * Nodes are built with createElement/setAttribute/textContent only (R4).
 */
import axe from 'axe-core';
import { registerCatalog } from '../../../src/catalog/register';

// config-and-thresholds.md §10B ANNOUNCE_MIN_GAP_MS. Test oracle: the engine passes
// T.ANNOUNCE_MIN_GAP_MS in production; packages/core/src/config/thresholds.ts does not exist yet.
registerCatalog({ announceMinGapMs: 250 });

export interface FixtureSpec {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string>>;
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
}

declare global {
  interface Window {
    ssFixture: SsFixture;
  }
}

function build(spec: FixtureSpec): HTMLElement {
  const el = document.createElement(spec.tag);
  for (const [name, value] of Object.entries(spec.attrs ?? {})) el.setAttribute(name, value);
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
