// Runs in the browser, bundled by audit-browser.ts and served with the engine bundle, axe and the
// catalog stylesheet. It does what the shell's surface does for a screen (core shell/dom-surface.ts):
// render the plan to a Tree (with the chrome the shell adds, F01), put the mode's tokens on the audit frame,
// mount the Tree there and run the real sandbox audit (analytic checks + self-hosted axe). Nothing here judges: the verdict is
// core's `auditInSandbox`. Elements are made only by core's mount (createElement, R4).
import { createDomSandboxPort } from '../../core/src/audit/dom-sandbox';
import { copyTokens } from '../../core/src/audit/frame-tokens';
import { auditInSandbox } from '../../core/src/audit/sandbox';
import type { SandboxPort } from '../../core/src/audit/sandbox';
import { mountScreen, renderPlan } from '../../core/src/compile/render';
import type { RenderEnv } from '../../core/src/compile/render';
import { AUDIT_TIMEOUT_MS } from '../../core/src/config/thresholds';
import { createDataStore } from '../../core/src/data/store';
import { MODE_PLAIN, applyTokens, deriveFor } from '../../core/src/shell/modes';
import { buildCopyTable } from '../../core/src/text/tables';
import type { ActionName, CopyTableFile, Effect } from '../../core/src/types';
import type { PageSetup, RunJob, RunResult } from './audit-protocol';

interface State {
  readonly env: Omit<RenderEnv, 'plain'>;
  readonly port: SandboxPort;
}
let state: State | undefined;

/** null when ready, else the reason (rule names only). */
function setup(s: PageSetup): string | null {
  const effects = new Map(s.effects.map(([name, effect]) => [name, effect as Effect]));
  const built = buildCopyTable(s.copyFile as CopyTableFile, { effects });
  if (!built.ok) return `copy table: ${built.errors.map((e) => e.detail).join('; ')}`;
  const data = createDataStore();
  for (const [action, value] of Object.entries(s.data)) data.put(action as ActionName, value);
  const prices = new Set(s.priceLeaves);
  state = {
    env: {
      copy: built.table,
      glossary: s.glossary,
      locale: built.table.meta.locale,
      data,
      currencyOf: (leaf) => (prices.has(leaf) ? s.currency : undefined),
      // A sample, not a person: the review screen draws a `$vault.<field>` line from here.
      vault: { reveal: (key) => `Sample ${key}` },
    },
    port: createDomSandboxPort({
      host: document,
      axeUrl: new URL('./audit-axe.js', location.href).href,
      catalogUrl: new URL('./shapeshift.js', location.href).href,
      stylesheets: s.stylesheets,
    }),
  };
  return null;
}

async function run(job: RunJob): Promise<RunResult> {
  if (state === undefined) return { ok: false, error: 'page not set up' };
  const derived = deriveFor(job.mode);
  const rendered = renderPlan(job.plan, { ...state.env, plain: MODE_PLAIN[job.mode], ...(job.chrome ? { chrome: job.chrome } : {}) });
  if (!rendered.ok) return { ok: false, error: `render: ${rendered.errors.map((e) => e.detail).join('; ')}` };
  const tree = rendered.value;
  const live = document.createElement('main'); // stands for `<main id="ss-root">`, which carries the mode's tokens
  applyTokens(live, job.mode, derived);
  let refused: string | undefined;
  const outcome = await auditInSandbox(state.port, {
    lang: derived.tokens.locale,
    dir: derived.tokens.dir,
    viewport: job.viewport,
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
  if (refused !== undefined) return { ok: false, error: refused };
  // auditInSandbox reports a crash or a timeout as failed checks plus the rule 'error' or 'timeout'.
  return { ok: true, checks: outcome.checks, rules: outcome.rules };
}

window.ssAuditPlans = { setup, run };
