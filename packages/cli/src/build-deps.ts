// What `build` and its tests need to run one site's screens: the loaded FlowGraph, copy table, site spec and
// catalog, and the `ScreensDeps` of the shell for a viewport. Every file is checked on the way in; one that
// fails stops the build with its name (no half-built set). Pure: reads nothing but the inputs it is given.
import { catalogAllowlist } from '../../core/src/compile/catalog-allowlist';
import * as validators from '../../core/src/compile/generated/validators.generated';
import { loadFlowGraph } from '../../core/src/flow/load';
import { loadSiteSpec } from '../../core/src/flow/site-spec';
import { catalogViewFromSchema } from '../../core/src/layout/catalog-view';
import type { CatalogView } from '../../core/src/layout/spec';
import type { ScreensDeps } from '../../core/src/shell/screens';
import { buildCopyTable } from '../../core/src/text/tables';
import type { CatalogHash, CopyKey, CopyTable, Effect, FlowGraph, SsError } from '../../core/src/types';
import { CliError } from './errors';
import { catalogHashOf } from './hash';
import { MSG } from './messages';
import type { SiteInputs } from './site-files';

export const errorLines = (errors: readonly SsError[]): string[] => errors.map((e) => `${e.code} ${e.detail}`);
const fail = (what: string, errors: readonly SsError[]): never => {
  throw new CliError(MSG.loadFailed(what, errorLines(errors)));
};

export interface Prepared {
  readonly graph: FlowGraph;
  readonly catalogHash: CatalogHash;
  readonly catalogView: CatalogView;
  /** The site's copy table merged with the engine's, checked. */
  readonly copy: CopyTable;
  /** The shell's own dependencies for a screen at this viewport height. */
  readonly depsFor: (viewport: { readonly height: number }) => ScreensDeps;
}

export function prepareSite(site: SiteInputs): Prepared {
  const graphLoaded = loadFlowGraph(site.flows, validators.flowGraph);
  if (!graphLoaded.ok) return fail('shapeshift-flows.json', graphLoaded.errors);
  const { graph } = graphLoaded;
  const effects = new Map<string, Effect>(site.contracts.map((c) => [c.name, c.effect]));
  const copy = buildCopyTable(site.copyFile, { effects });
  if (!copy.ok) return fail('copy table', copy.errors);
  const hasCopy = (k: CopyKey): boolean => copy.table.entries.has(k);
  const spec = site.spec === undefined ? undefined : loadSiteSpec(site.spec, { graph, actions: site.contracts, hasCopy }, validators.siteSpec);
  if (spec !== undefined && !spec.ok) return fail('shapeshift-spec.json', spec.errors);
  const catalogView = catalogViewFromSchema(site.catalogSchema);
  const catalog = catalogAllowlist(site.catalogSchema);
  return {
    graph,
    catalogHash: catalogHashOf(site.catalogSchema),
    catalogView,
    copy: copy.table,
    depsFor: (viewport) => ({
      graph,
      contracts: site.contracts,
      copy: copy.table,
      catalog,
      catalogView,
      validatePlan: validators.plan,
      viewportHeightPx: () => viewport.height,
      ...(spec?.ok ? { spec: spec.spec } : {}),
      ...(site.review ? { review: site.review } : {}),
    }),
  };
}
