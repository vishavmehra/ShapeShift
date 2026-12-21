// The real hotel for the flow proofs: its flow, contracts, engine and hotel copy tables, and site spec,
// loaded the way the shell loads them, with `createScreens` over the live catalog and plan validator.
import { readFileSync } from 'node:fs';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { createScreens } from '../../src/shell/screens';
import type { PlanBasis } from '../../src/shell/plan-context';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile } from '../../src/types';
import { realCatalog } from '../compile/schemas';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { engineCopy, hotelCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
export const copy = built.table;
export const hasCopy = (k: CopyKey): boolean => copy.entries.has(k);

const specJson: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));
const loaded = loadSiteSpec(specJson, { graph: hotelGraph(), actions: hotelActions, hasCopy });
if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
export const spec = loaded.spec;

export const basis: PlanBasis = { graph: hotelGraph(), contracts: hotelActions, copy, catalog: catalogAllowlist(realCatalog()) };

/** Every step's checked pages, for a window `viewportHeightPx` tall, over the hotel's contracts or a variant of them. */
export const screensFor = (viewportHeightPx = 800, contracts: PlanBasis['contracts'] = hotelActions) =>
  createScreens({ ...basis, contracts, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => viewportHeightPx });
