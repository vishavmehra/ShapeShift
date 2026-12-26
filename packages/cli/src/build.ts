// `shapeshift build`: every screen of the site's FlowGraph, for each mode at each reference
// viewport, through the same pipeline the browser runs (core shell/screens: step spec, solver,
// checkPlan = I1, I2, I3, I4 references, I6, I7, I8). No model, no randomness: same inputs, same set.
// The axe run and the analytic checks need a browser (audit/dom-sandbox.ts), so this set records
// them as not run (audit "build-static"); `sign` turns that into a "fail" record, which makes the
// browser's gate fall back to its live audit. Nothing here claims an audit that did not happen.
// With a previous build.json of the same catalog, a plan whose hash is unchanged keeps the checks the
// browser audit (audit-browser.ts) wrote for it, so `build` is idempotent and the drift check
// (`git diff --exit-code attest/build.json`) means "the set of plans changed".
// With `options.search` (the CLI turns it on) the seeded MAP-Elites layout search (search/, technical-doc 5.4) adds the
// plans of every class and motor-slope bin: seeded with the solver's own layout, every page through the same checks.
// ponytail: the error-summary variant of a form page (one extra first node) is not enumerated; a
// plan not in the set simply gets the live audit.
import { planHash } from '../../core/src/compile/plan-hash';
import { initialState } from '../../core/src/flow/state';
import { hasNoScreen, stayOf } from '../../core/src/flow/stay';
import { nicheLabel } from '../../core/src/layout/niche';
import { deriveFor } from '../../core/src/shell/modes';
import { createScreens } from '../../core/src/shell/screens';
import type { Mode } from '../../core/src/shell/modes';
import type { AuditChecks, CatalogHash, PlanHash, PlanPage, ScreenPlan } from '../../core/src/types';
import { AUDIT_KIND, AUDIT_KIND_BROWSER, BROWSER_ONLY, CHECKED_IN_NODE, CHECKED_IN_BROWSER, MODES, REFERENCE_VIEWPORTS } from './config';
import { errorLines, prepareSite } from './build-deps';
import { holdVariants } from './hold-variants';
import type { Compared } from './agents/compare';
import { SEARCH } from './search/config';
import { searchViewport } from './search/run';
import type { ProposalSource } from './search/proposer';
import type { SearchStats } from './search/run';
import type { SiteInputs } from './site-files';

// VERIFY IN BROWSER: axe and the analytic checks need the audit sandbox (audit/dom-sandbox.ts); a later
// browser step must supply real checks. Until then this is what every plan carries.
/** The browser-only checks as they stand after a build: not run. Axe "incomplete" counts as a failure (api-contracts 6). */
export const NOT_RUN: AuditChecks = {
  axe: { violations: 0, incomplete: 1, rulesVersion: 'not-run' },
  analytic: 'fail',
};

/** What the browser audit saw: failed rule ids (axe and analytic), and why it could not run, if it could not. Never page content. */
export interface PlanAudit {
  readonly rules: readonly string[];
  readonly error?: string;
}

export interface PlanEntry {
  readonly planHash: PlanHash;
  readonly step: string;
  readonly page?: PlanPage;
  /** Which builds produced this exact plan, for example `lean@390x844`; sorted. */
  readonly for: readonly string[];
  readonly checks: AuditChecks;
  /** Present once the browser audit has run for this plan. */
  readonly audit?: PlanAudit;
}

export type AuditKindName = typeof AUDIT_KIND | typeof AUDIT_KIND_BROWSER;

/** What the layout search was given and did; recorded so `audit` reproduces the same set. No clock, no timing. */
export interface SearchMeta extends SearchStats {
  readonly seed: number;
  readonly evalsPerStep: number;
  /** Plans the browser audit rejected; the search ships the next-best layout instead (sorted). */
  readonly rejected: readonly string[];
}

export interface BuildSet {
  readonly v: 1;
  /** `browser-sandbox` only when every plan has been through the browser audit. */
  readonly audit: AuditKindName;
  readonly site: string;
  readonly catalogHash: CatalogHash;
  readonly catalogVersion: string;
  readonly checked: readonly string[];
  readonly browserOnly: readonly string[];
  /** Present when the layout search ran. */
  readonly search?: SearchMeta;
  readonly plans: readonly PlanEntry[];
}

export interface BuildOptions {
  /** Run the layout search. Off by default so the mode plans alone are quick to build; the CLI turns it on. */
  readonly search?: { readonly seed?: number; readonly evalsPerStep?: number; readonly rejected?: readonly string[]; readonly proposals?: ProposalSource };
}

export interface Refusal {
  readonly who: string;
  readonly errors: readonly string[];
}

/** One audit run: a plan as one build shows it (mode, viewport). */
export interface AuditJob {
  readonly planHash: PlanHash;
  readonly plan: ScreenPlan;
  readonly mode: Mode;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly build: string;
}

export type BuildOutcome =
  | { readonly ok: true; readonly set: BuildSet; readonly jobs: readonly AuditJob[]; /** Niches whose own solver layout failed a check, so the search left them out. */ readonly seedFailures: readonly string[]; /** The regression agents' rows for every layout family the search served: `regress` and the pipeline summarise them. */ readonly regression: readonly Compared[] }
  | { readonly ok: false; readonly refusals: readonly Refusal[] };

/** The audit kind and the checks that stand behind a set: browser-sandbox once every plan was audited. */
export function describeAudit(plans: readonly PlanEntry[]): Pick<BuildSet, 'audit' | 'checked' | 'browserOnly'> {
  const all = plans.length > 0 && plans.every((p) => p.audit !== undefined);
  return all
    ? { audit: AUDIT_KIND_BROWSER, checked: [...CHECKED_IN_NODE, ...CHECKED_IN_BROWSER], browserOnly: [] }
    : { audit: AUDIT_KIND, checked: CHECKED_IN_NODE, browserOnly: BROWSER_ONLY };
}

export async function buildSite(site: SiteInputs, previous?: BuildSet, options: BuildOptions = {}): Promise<BuildOutcome> {
  const { graph, catalogHash, catalogView, depsFor } = prepareSite(site);
  const holds = holdVariants(graph);
  const found = new Map<string, { entry: Omit<PlanEntry, 'for'>; plan: ScreenPlan; builds: Map<string, Pick<AuditJob, 'mode' | 'viewport'>>; order: number }>();
  const refusals: Refusal[] = [];
  const seed = options.search?.seed ?? SEARCH.defaultSeed;
  const evalsPerStep = options.search?.evalsPerStep ?? SEARCH.evalsPerStep;
  const rejected = [...new Set(options.search?.rejected ?? [])].sort();
  const searchTotals = { archives: 0, evals: 0, accepted: 0, refused: 0, improved: 0, niches: 0, unserved: 0 };
  const seedFailures: string[] = [];
  const regression: Compared[] = [];

  for (const viewport of REFERENCE_VIEWPORTS) {
    const deps = depsFor(viewport);
    const screens = createScreens(deps);
    for (const mode of MODES) {
      const derived = deriveFor(mode);
      // The lean room page (D-156) holds the room's details and the quote on the choose and collect screens: those steps have none of their own.
      const stay = stayOf(graph, derived, (k) => deps.copy.entries.has(k));
      for (const [order, step] of graph.steps.entries()) {
        if (step.kind === 'read' || step.kind === 'write' || step.kind === 'irreversible') continue;
        if (stay !== undefined && hasNoScreen(stay, step.id)) continue;
        const variants = [{ label: '', hold: undefined }, ...(holds.get(step.id) ?? []).map((h) => ({ label: `+${h.label}`, hold: h.spec }))];
        for (const v of variants) {
          const build = `${mode}@${viewport.width}x${viewport.height}${v.label}`;
          const got = await screens(step, derived, initialState(graph), v.hold ? { hold: v.hold } : {});
          if (!got.ok) {
            refusals.push({ who: `step ${step.id}, ${build}`, errors: errorLines(got.errors) });
            continue;
          }
          for (const plan of got.pages) {
            const hash = await planHash(plan);
            const seen = found.get(hash);
            const where = { mode, viewport: { width: viewport.width, height: viewport.height } };
            if (seen) seen.builds.set(build, where);
            else found.set(hash, { entry: { planHash: hash, step: plan.step, ...(plan.page ? { page: plan.page } : {}), checks: NOT_RUN }, plan, builds: new Map([[build, where]]), order });
          }
        }
      }
    }
    if (options.search !== undefined) {
      const found2 = await searchViewport(deps, viewport, holds, { seed, evalsPerStep, rejected: new Set(rejected), ...(options.search?.proposals ? { proposals: options.search.proposals } : {}) });
      seedFailures.push(...found2.seedFailures);
      regression.push(...found2.regression);
      for (const k of Object.keys(searchTotals) as (keyof SearchStats)[]) searchTotals[k] += found2.stats[k];
      const order = new Map(graph.steps.map((st, i) => [st.id as string, i] as const));
      for (const shipped of found2.shipped) {
        const build = nicheLabel(shipped.classId, shipped.bBin, viewport) + shipped.holdLabel; // the label the shell looks up (layout/niche.ts), one template
        const where = { mode: shipped.mode, viewport: { width: viewport.width, height: viewport.height } };
        for (const plan of shipped.plans) {
          const hash = await planHash(plan);
          const seen = found.get(hash);
          if (seen) seen.builds.set(build, where);
          else found.set(hash, { entry: { planHash: hash, step: plan.step, ...(plan.page ? { page: plan.page } : {}), checks: NOT_RUN }, plan, builds: new Map([[build, where]]), order: order.get(plan.step) ?? 0 });
        }
      }
    }
  }
  if (refusals.length > 0) return { ok: false, refusals };

  const kept = new Map((previous?.catalogHash === catalogHash ? previous.plans : []).map((p) => [p.planHash, p]));
  const ordered = [...found.values()].sort(
    (a, b) => a.order - b.order || (a.entry.page?.index ?? 0) - (b.entry.page?.index ?? 0) || (a.entry.planHash < b.entry.planHash ? -1 : 1),
  );
  const plans = ordered.map(({ entry, builds }): PlanEntry => {
    const old = kept.get(entry.planHash);
    return { ...entry, for: [...builds.keys()].sort(), ...(old ? { checks: old.checks, ...(old.audit ? { audit: old.audit } : {}) } : {}) };
  });
  // One audit run per plan, mode and viewport: two classes that share a plan and a mode would run the same page twice.
  const jobs = ordered.flatMap(({ entry, plan, builds }) => {
    const once = new Set<string>();
    return [...builds.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .filter(([, where]) => {
        const key = `${where.mode}@${where.viewport.width}x${where.viewport.height}`;
        return !once.has(key) && (once.add(key), true);
      })
      .map(([build, where]): AuditJob => ({ planHash: entry.planHash, plan, build, ...where }));
  });
  return {
    ok: true,
    set: {
      v: 1,
      site: site.name,
      catalogHash,
      catalogVersion: catalogView.version,
      ...describeAudit(plans),
      ...(options.search === undefined ? {} : { search: { seed, evalsPerStep, ...searchTotals, rejected } }),
      plans,
    },
    jobs,
    seedFailures,
    regression,
  };
}
