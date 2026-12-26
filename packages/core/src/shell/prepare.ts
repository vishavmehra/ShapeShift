// Everything Site mode needs before it starts, from the files a site ships: the FlowGraph and the
// site spec (both loaded with injected, precompiled validators, because the page CSP has no
// unsafe-eval), the copy table and glossary, the catalog view and the screen pipeline. Pure apart
// from the viewport read. Any file that does not load fails the whole boot (technical-doc §7.7).
import { catalogAllowlist } from '../compile/catalog-allowlist';
import type { ValidateFn } from '../compile/validate';
import { loadFlowGraph, type GraphValidator } from '../flow/load';
import type { Round } from '../flow/teachback';
import { loadSiteSpec, type SiteSpec, type SpecValidator } from '../flow/site-spec';
import { catalogViewFromSchema } from '../layout/catalog-view';
import { binAbility } from '../layout/ability-bins';
import { createPlanCache, type PlanCache } from '../layout/cache';
import { cachedSolve } from '../layout/cached-solve';
import { nicheLabel } from '../layout/niche';
import { createCopyText, type CopyText } from '../ports/dialog-presenters';
import type { ActionContract, CopyKey, CopyTable, CopyTableFile, Derived, Effect, FlowGraph, Glossary, SsError, StepId } from '../types';
import { buildCopyTables, type CopyTables } from './copy-tables';
import { numericFields } from './plan-context';
import { createScreens, type ScreensDeps } from './screens';
import type { ShippedPlans } from './shipped-plans';
import type { ScreenSource, ScreensResult } from './surface';

/** A site that asked for a question but whose screen pipeline cannot draw it: no screen, so the shell fails open. */
const NO_TEACH: ScreensResult = { ok: false, errors: [{ code: 'CONFIG', detail: 'no teach-back screen', at: 'shell.prepare' }] };

/** The files and functions a site hands over (files already parsed, validators already built). */
export interface SiteFiles {
  /** `shapeshift-flows.json`. */
  readonly flows: unknown;
  /** The FlowGraph schema, precompiled (tools/build-validators.mjs). */
  readonly validateGraph: GraphValidator;
  readonly contracts: readonly ActionContract[];
  /** `shapeshift-spec.json` (D-69), as parsed. */
  readonly spec?: unknown;
  /** The site-spec schema, precompiled. */
  readonly validateSpec: SpecValidator;
  /** Core copy merged with the site's. */
  readonly copyFile: CopyTableFile;
  /** Other languages, by language (`hi`): each already merged (core and site). Laid over `copyFile`, so a missing key shows the base wording (copy-tables.ts). */
  readonly copyFiles?: Readonly<Record<string, CopyTableFile>>;
  readonly glossary: Glossary;
  /** `catalog.schema.json`, for the component list. */
  readonly catalogSchema: unknown;
  /** The ScreenPlan schema, precompiled. */
  readonly validatePlan: ValidateFn;
  /** For a review step: what invariant I8 judges it against (the site's reviewDetails and price fields). */
  readonly review?: ScreensDeps['review'];
  /** The question before the irreversible action (one-step, S-12c). Absent: none is asked. */
  readonly teachBack?: ScreensDeps['teachBack'];
  readonly viewportHeightPx?: () => number;
  readonly viewportWidthPx?: () => number;
  /** The searched layouts the site ships (`loadShipped`). Absent or null: every screen is solved live, as before (T-664). */
  readonly shipped?: ShippedPlans | null;
}

export type Prepared =
  | {
      readonly ok: true;
      readonly graph: FlowGraph;
      readonly spec: SiteSpec | undefined;
      /** The question before the irreversible action, as `screens.teach` was built from it: `SiteFiles.teachBack`, else the spec's entry. */
      readonly teachBack: ScreensDeps['teachBack'];
      /** Fields whose value an action wants as a number. */
      readonly numeric: ReadonlySet<string>;
      readonly copyFor: (locale: string) => CopyText;
      /** The tables, one per language, for the surface that draws and for the catalog's own words. */
      readonly tables: CopyTables;
      readonly screens: ScreenSource;
      /** The solver's cache: the shell empties it when it stops (Forget me, T-019). */
      readonly planCache: PlanCache;
    }
  | { readonly ok: false; readonly errors: readonly SsError[] };

export function prepareSite(f: SiteFiles): Prepared {
  const loaded = loadFlowGraph(f.flows, f.validateGraph);
  if (!loaded.ok) return loaded;
  // D-92: a copy key bound to a write or irreversible action must say it is never written by a model.
  const effects = new Map<string, Effect>(f.contracts.map((c) => [c.name, c.effect]));
  const built = buildCopyTables(f.copyFile, f.copyFiles, { effects });
  if (!built.ok) return built;
  const table = built.for(f.copyFile.meta.locale);
  const hasCopy = (k: CopyKey): boolean => table.entries.has(k);
  const spec = f.spec === undefined ? undefined : loadSiteSpec(f.spec, { graph: loaded.graph, actions: f.contracts, hasCopy }, f.validateSpec);
  if (spec !== undefined && !spec.ok) return spec;
  // The question before the irreversible action: what the files hand in wins, else the site spec's entry (flow.md S-12c).
  const teachBack = f.teachBack ?? spec?.spec.teachBack;
  const basis = {
    graph: loaded.graph,
    contracts: f.contracts,
    copy: table,
    catalog: catalogAllowlist(f.catalogSchema),
  };
  const catalogView = catalogViewFromSchema(f.catalogSchema);
  // The layout the build searched for this visitor's niche (class, motor-slope bin, this window), if the site ships one (T-664).
  const shippedFor = (step: StepId, derived: Derived) => {
    const viewport = { width: (f.viewportWidthPx ?? (() => globalThis.innerWidth))(), height: (f.viewportHeightPx ?? (() => globalThis.innerHeight))() };
    return f.shipped?.pick(step, nicheLabel(derived.classId, binAbility(derived.ability).bBin, viewport));
  };
  // The other layouts the build shipped for the same class and window, to try when the chosen one is refused (T-236, audit/next-elite.ts).
  const elitesFor = (step: StepId, derived: Derived, refused: readonly string[]) => {
    const viewport = { width: (f.viewportWidthPx ?? (() => globalThis.innerWidth))(), height: (f.viewportHeightPx ?? (() => globalThis.innerHeight))() };
    return f.shipped?.elites(step, nicheLabel(derived.classId, binAbility(derived.ability).bBin, viewport), refused) ?? [];
  };
  // One plan cache for the shell (memory only, D-62; emptied when the shell stops): the key holds every input the solver reads, so every language shares it.
  const planCache = createPlanCache(Date.now);
  const solve = cachedSolve(planCache);
  // The plans are checked against the words they will show: one pipeline per language (the same structure, the language's table).
  const pipelines = new Map<CopyTable, ScreenSource>();
  const pipelineFor = (locale: string): ScreenSource => {
    const copy = built.for(locale);
    const have = pipelines.get(copy);
    if (have !== undefined) return have;
    const made = createScreens({
      ...basis,
      copy,
      catalogView,
      validatePlan: f.validatePlan,
      viewportHeightPx: f.viewportHeightPx ?? (() => globalThis.innerHeight),
      solve,
      ...(spec ? { spec: spec.spec } : {}),
      ...(f.shipped ? { shipped: shippedFor, elites: elitesFor } : {}),
      ...(f.review ? { review: f.review } : {}),
      ...(teachBack ? { teachBack } : {}),
    });
    pipelines.set(copy, made);
    return made;
  };
  const screens: ScreenSource = Object.assign(
    (...args: Parameters<ScreenSource>) => pipelineFor(args[1].tokens.locale)(...args),
    {
      startOf: (id: StepId, derived: Derived) => pipelineFor(derived.tokens.locale).startOf?.(id, derived) ?? id,
      skips: (id: StepId, derived: Derived) => pipelineFor(derived.tokens.locale).skips?.(id, derived) === true,
      owns: (id: StepId, derived: Derived) => pipelineFor(derived.tokens.locale).owns?.(id, derived) === true,
      counted: (id: StepId, derived: Derived) => pipelineFor(derived.tokens.locale).counted?.(id, derived) ?? true,
      nextKeys: (id: StepId, derived: Derived) => pipelineFor(derived.tokens.locale).nextKeys?.(id, derived) ?? [],
      ...(f.shipped ? { offers: (...args: Parameters<NonNullable<ScreenSource['offers']>>) => pipelineFor(args[1].tokens.locale).offers?.(...args) ?? Promise.resolve([]) } : {}),
    },
    teachBack === undefined ? {} : { teach: (round: Round, expected: number, derived: Derived): ScreensResult => pipelineFor(derived.tokens.locale).teach?.(round, expected, derived) ?? NO_TEACH },
  );
  const speakers = new Map<string, CopyText>();
  return {
    ok: true,
    graph: loaded.graph,
    spec: spec?.spec,
    teachBack,
    numeric: numericFields(basis),
    screens,
    planCache,
    copyFor: (locale) => {
      const have = speakers.get(locale);
      if (have !== undefined) return have;
      const made = createCopyText(built.for(locale), f.glossary, locale);
      speakers.set(locale, made);
      return made;
    },
    tables: built,
  };
}
