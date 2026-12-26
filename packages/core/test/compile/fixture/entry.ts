/**
 * Test-only bundle entry (never shipped): the real catalog, render, mount and commit in a page,
 * driven from render.pw.ts through window.ssRender. Data and copy arrive as plain JSON.
 */
import { createCommitter } from '../../../src/compile/commit';
import type { CommitOutcome } from '../../../src/compile/commit';
import { mountScreen, renderPlan } from '../../../src/compile/render';
import type { Tree } from '../../../src/compile/render';
import { registerCatalog } from '../../../src/catalog/register';
import { createDataStore } from '../../../src/data/store';
import { buildCopyTable } from '../../../src/text/tables';
import type { CopyTableFile, JsonValue, SafeText, ScreenPlan, VaultRef } from '../../../src/types';
import core from '../../../src/copy/en.json';

export interface ShowSpec {
  readonly plan: ScreenPlan;
  readonly copy: Readonly<Record<string, unknown>>;
  readonly data: Readonly<Record<string, JsonValue>>;
  readonly generation: number;
  /** What the FlowStore holds for the step's fields (pre-fill), and the vault's values behind its `$vault` pointers. */
  readonly answers?: Readonly<Record<string, JsonValue | VaultRef>>;
  readonly vaultValues?: Readonly<Record<string, string>>;
  readonly glossary?: { names: object; locked: Record<string, { en: string; hi: string }> };
}
export interface ShowResult {
  readonly outcome: CommitOutcome | 'render-error' | 'mount-error';
  readonly errors: readonly string[];
}

declare global {
  interface Window {
    ssRender: {
      show(spec: ShowSpec): ShowResult;
      mountTree(tree: Tree): string[];
      showOriginal(generation: number): void;
      announce(text: string): void;
    };
  }
}

registerCatalog({ announceMinGapMs: 0 });
const root = document.getElementById('ss-root') as HTMLElement;
const original = document.getElementById('original') as HTMLElement;
const committer = createCommitter({ root, original });

window.ssRender = {
  show(spec) {
    const built = buildCopyTable({ ...(core as object), ...spec.copy } as unknown as CopyTableFile);
    if (!built.ok) return { outcome: 'render-error', errors: built.errors.map((e) => e.detail) };
    const store = createDataStore();
    for (const [k, v] of Object.entries(spec.data)) store.put(k as never, v);
    const glossary = (spec.glossary ?? { names: {}, locked: {} }) as never;
    const rendered = renderPlan(spec.plan, {
      copy: built.table, glossary, locale: 'en-IN', data: store,
      currencyOf: (leaf) => (['pricePerNight', 'roomCost', 'cleaningFee', 'total'].includes(leaf) ? 'INR' : undefined),
      ...(spec.answers === undefined ? {} : { answers: spec.answers }),
      ...(spec.vaultValues === undefined ? {} : { vault: { reveal: (k) => spec.vaultValues?.[k] } }),
    });
    if (!rendered.ok) return { outcome: 'render-error', errors: rendered.errors.map((e) => e.detail) };
    const mounted = mountScreen(document, rendered.value);
    if (!mounted.ok) return { outcome: 'mount-error', errors: mounted.errors.map((e) => e.detail) };
    return { outcome: committer.commit(mounted.value, spec.generation), errors: [] };
  },
  mountTree: (tree) => {
    const r = mountScreen(document, tree);
    return r.ok ? [] : r.errors.map((e) => e.detail);
  },
  showOriginal: (generation) => committer.showOriginal(generation),
  announce: (text) => committer.announce(text as SafeText),
};
