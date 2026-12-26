// Runs in the browser (bundled by warm-equality.test.ts, never shipped). Audits one plan the way audit-page.ts does, on two ports built the
// same way: one nobody warms (a new frame per audit, the product before NEW-12) and one that is warmed (one frame reused, wiped after each audit).
import { createDomSandboxPort } from '../../../core/src/audit/dom-sandbox';
import { copyTokens } from '../../../core/src/audit/frame-tokens';
import { auditInSandbox } from '../../../core/src/audit/sandbox';
import type { SandboxPort } from '../../../core/src/audit/sandbox';
import { mountScreen, renderPlan } from '../../../core/src/compile/render';
import type { RenderEnv } from '../../../core/src/compile/render';
import { AUDIT_TIMEOUT_MS } from '../../../core/src/config/thresholds';
import { createDataStore } from '../../../core/src/data/store';
import { MODE_PLAIN, applyTokens, deriveFor } from '../../../core/src/shell/modes';
import { buildCopyTable } from '../../../core/src/text/tables';
import type { ActionName, AuditChecks, CopyTableFile, Effect } from '../../../core/src/types';
import type { PageSetup, RunJob } from '../../src/audit-protocol';

export interface Verdict {
  readonly ok: boolean;
  readonly checks?: AuditChecks;
  readonly rules?: readonly string[];
  /** A rule name or a copy key, never page content. */
  readonly error?: string;
  readonly ms: number;
}
export interface Pair {
  readonly fresh: Verdict;
  readonly warm: Verdict;
}
declare global {
  interface Window {
    ssEquality?: { setup(s: PageSetup): string | null; run(job: RunJob): Promise<Pair> };
  }
}

interface State {
  readonly env: Omit<RenderEnv, 'plain'>;
  readonly fresh: SandboxPort;
  readonly warm: SandboxPort;
}
let state: State | undefined;

function setup(s: PageSetup): string | null {
  const built = buildCopyTable(s.copyFile as CopyTableFile, { effects: new Map(s.effects.map(([name, effect]) => [name, effect as Effect])) });
  if (!built.ok) return `copy table: ${built.errors.map((e) => e.detail).join('; ')}`;
  const data = createDataStore();
  for (const [action, value] of Object.entries(s.data)) data.put(action as ActionName, value);
  const prices = new Set(s.priceLeaves);
  const port = (): SandboxPort =>
    createDomSandboxPort({
      host: document,
      axeUrl: new URL('./audit-axe.js', location.href).href,
      catalogUrl: new URL('./shapeshift.js', location.href).href,
      stylesheets: s.stylesheets,
    });
  state = {
    env: {
      copy: built.table,
      glossary: s.glossary,
      locale: built.table.meta.locale,
      data,
      currencyOf: (leaf) => (prices.has(leaf) ? s.currency : undefined),
      vault: { reveal: (key) => `Sample ${key}` }, // a sample, not a person
    },
    fresh: port(),
    warm: port(),
  };
  return null;
}

async function audit(port: SandboxPort, job: RunJob, which: 'fresh' | 'warm'): Promise<Verdict> {
  if (state === undefined) return { ok: false, error: 'page not set up', ms: 0 };
  const derived = deriveFor(job.mode);
  const started = performance.now();
  const spec = { lang: derived.tokens.locale, dir: derived.tokens.dir, viewport: job.viewport };
  if (which === 'warm') await port.warm?.(spec); // idempotent: the first call builds the frame, the rest join it
  const rendered = renderPlan(job.plan, { ...state.env, plain: MODE_PLAIN[job.mode] });
  if (!rendered.ok) return { ok: false, error: `render: ${rendered.errors.map((e) => e.detail).join('; ')}`, ms: 0 };
  const tree = rendered.value;
  const live = document.createElement('main'); // stands for `<main id="ss-root">`, which carries the mode's tokens
  applyTokens(live, job.mode, derived);
  let refused: string | undefined;
  const outcome = await auditInSandbox(port, {
    ...spec,
    timeoutMs: AUDIT_TIMEOUT_MS,
    minTargetPx: derived.tokens.targetPx,
    tokens: (frameRoot) => copyTokens(live, frameRoot),
    populate: (frame) => {
      const mounted = mountScreen(frame.document, tree);
      if (!mounted.ok) {
        refused = `mount: ${mounted.errors.map((e) => e.detail).join('; ')}`;
        throw new Error('mount refused');
      }
      frame.root.append(mounted.value.root);
    },
  });
  const ms = performance.now() - started;
  return refused === undefined ? { ok: true, checks: outcome.checks, rules: [...outcome.rules].sort(), ms } : { ok: false, error: refused, ms };
}

window.ssEquality = {
  setup,
  async run(job) {
    if (state === undefined) throw new Error('page not set up');
    const fresh = await audit(state.fresh, job, 'fresh');
    const warm = await audit(state.warm, job, 'warm');
    return { fresh, warm };
  },
};
