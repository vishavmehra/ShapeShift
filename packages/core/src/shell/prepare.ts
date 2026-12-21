// Everything Site mode needs before it starts, from the files a site ships: the FlowGraph and the
// site spec (both loaded with injected, precompiled validators, because the page CSP has no
// unsafe-eval), the copy table and glossary, the catalog view and the screen pipeline. Pure apart
// from the viewport read. Any file that does not load fails the whole boot (technical-doc §7.7).
import { catalogAllowlist } from '../compile/catalog-allowlist';
import type { ValidateFn } from '../compile/validate';
import { loadFlowGraph, type GraphValidator } from '../flow/load';
import { loadSiteSpec, type SiteSpec, type SpecValidator } from '../flow/site-spec';
import { catalogViewFromSchema } from '../layout/catalog-view';
import { createCopyText, type CopyText } from '../ports/dialog-presenters';
import { buildCopyTable } from '../text/tables';
import type { ActionContract, CopyKey, CopyTableFile, Effect, FlowGraph, Glossary, SsError } from '../types';
import { numericFields } from './plan-context';
import { createScreens, type ScreensDeps } from './screens';
import type { ScreenSource } from './surface';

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
  readonly glossary: Glossary;
  /** `catalog.schema.json`, for the component list. */
  readonly catalogSchema: unknown;
  /** The ScreenPlan schema, precompiled. */
  readonly validatePlan: ValidateFn;
  /** For a review step: what invariant I8 judges it against (the site's reviewDetails and price fields). */
  readonly review?: ScreensDeps['review'];
  readonly viewportHeightPx?: () => number;
}

export type Prepared =
  | {
      readonly ok: true;
      readonly graph: FlowGraph;
      readonly spec: SiteSpec | undefined;
      /** Fields whose value an action wants as a number. */
      readonly numeric: ReadonlySet<string>;
      readonly copyFor: (locale: string) => CopyText;
      readonly screens: ScreenSource;
    }
  | { readonly ok: false; readonly errors: readonly SsError[] };

export function prepareSite(f: SiteFiles): Prepared {
  const loaded = loadFlowGraph(f.flows, f.validateGraph);
  if (!loaded.ok) return loaded;
  // D-92: a copy key bound to a write or irreversible action must say it is never written by a model.
  const effects = new Map<string, Effect>(f.contracts.map((c) => [c.name, c.effect]));
  const built = buildCopyTable(f.copyFile, { effects });
  if (!built.ok) return built;
  const { table } = built;
  const hasCopy = (k: CopyKey): boolean => table.entries.has(k);
  const spec = f.spec === undefined ? undefined : loadSiteSpec(f.spec, { graph: loaded.graph, actions: f.contracts, hasCopy }, f.validateSpec);
  if (spec !== undefined && !spec.ok) return spec;
  const basis = {
    graph: loaded.graph,
    contracts: f.contracts,
    copy: table,
    catalog: catalogAllowlist(f.catalogSchema),
  };
  const screens = createScreens({
    ...basis,
    catalogView: catalogViewFromSchema(f.catalogSchema),
    validatePlan: f.validatePlan,
    viewportHeightPx: f.viewportHeightPx ?? (() => globalThis.innerHeight),
    ...(spec ? { spec: spec.spec } : {}),
    ...(f.review ? { review: f.review } : {}),
  });
  return {
    ok: true,
    graph: loaded.graph,
    spec: spec?.spec,
    numeric: numericFields(basis),
    screens,
    copyFor: (locale) => createCopyText(table, f.glossary, locale),
  };
}
