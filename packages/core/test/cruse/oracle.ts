// The rules PR-14 holds a mapper to, as one function: `violations(mapper, presentation)` names each
// rule a mapping breaks (empty when it keeps them all). The real mapper must break none, over
// everything `arbCruse` makes; each negative mapper in `mapper.property.test.ts` must break at
// least one. The checks use the shipped validators and the real renderer, not the mapper's own types.
import { PEER_CHOICE_CARDS_MAX, PEER_NAME_MAX_CHARS, PEER_OPTIONS_MAX, PEER_TEXT_MAX_CHARS, PEER_TOTAL_MAX_CHARS } from '../../src/config/thresholds';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { checkPlan } from '../../src/compile/check-plan';
import * as generated from '../../src/compile/generated/validators.generated';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import type { CopyMap } from '../../src/compile/plan-walk';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import type { Validators } from '../../src/compile/validate';
import { peerBindingContext } from '../../src/cruse/contract';
import type { MapContext, MappedPeer, PeerInput } from '../../src/cruse/types';
import { createDataStore } from '../../src/data/store';
import en from '../../src/copy/en.json';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile, JsonValue } from '../../src/types';
import { realCatalog } from '../compile/schemas';
import { glossary } from '../text/glossary';
import { CANARY, PAYLOAD } from './arb-cruse';

export type Mapper = (input: PeerInput, ctx: MapContext) => MappedPeer;

const shipped: Validators = generated;
const built = buildCopyTable(en as unknown as CopyTableFile);
if (!built.ok) throw new Error('the core copy table must build');
const table = built.table;
const copy: CopyMap = new Map(Object.entries(en).filter(([k]) => k !== 'meta').map(([k, v]) => [k as CopyKey, v as never]));
const catalog = catalogAllowlist(realCatalog());

export const CTX: MapContext = {
  catalog: '0.4.0',
  class: 'C3',
  step: 'peer',
  join: { field: en['peer.join.field'].text, option: en['peer.join.option'].text },
};
export const COPY = en;
export const input = (presentation: unknown, name = 'Seabreeze Hotel'): PeerInput => ({ origin: 'https://hotel.example', name, presentation });

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NOT_ADAPTED = ['table', 'chart', 'form', 'html', 'action'] as const;
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
/** What the renderer leaves of a character: the ones `visible()` keeps and that show nothing are dropped. */
export const compact = (s: string): string => s.replace(/[ \t\n\p{Zs}]/gu, '');

/** The components a presentation has by the runtime's own rules, or undefined when it is not a presentation. */
function componentsOf(p: unknown): unknown[] | undefined {
  if (!obj(p) || (Object.hasOwn(p, 'version') && p['version'] !== 1)) return undefined;
  return Array.isArray(p['components']) ? p['components'] : typeof p['kind'] === 'string' ? [p] : undefined;
}

/** The text an adapted component brings, piece by piece, before any splitting. */
function wanted(c: Record<string, unknown>): string[] {
  const out = [c['title'], c['description']].flatMap((t) => text(t) ?? []);
  if (c['kind'] === 'report') out.push(...(text(c['markdown']) ?? []));
  if (c['kind'] === 'confirm') out.push(...(text(c['confirmText']) ?? []));
  if (c['kind'] === 'info' && obj(c['fields'])) {
    for (const [k, v] of Object.entries(c['fields'])) if (text(v) !== undefined) out.push(`${k}${CTX.join.field}${text(v)}`);
  }
  return out;
}

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const counts = (s: string): Map<string, number> => [...s].reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map<string, number>());

/** The mapped screen as the real renderer draws it, with the real core copy table. */
export function renderMapped(m: MappedPeer): { readonly tree?: Tree; readonly error?: string } {
  const store = createDataStore();
  store.put('peer' as never, m.data as unknown as JsonValue);
  const env: RenderEnv = { copy: table, glossary, locale: 'en-IN', data: store, currencyOf: () => undefined };
  const r = renderPlan(m.plan, env);
  return r.ok ? { tree: r.value } : { error: r.errors.map((e) => e.detail).join('; ') };
}

function shownCheck(m: MappedPeer, errs: string[]): Tree | undefined {
  const r = renderMapped(m);
  if (r.error !== undefined) errs.push(`does not render: ${r.error}`);
  return r.tree;
}

export function violations(map: Mapper, presentation: unknown): string[] {
  const errs: string[] = [];
  let m: MappedPeer;
  try {
    m = map(input(presentation), CTX);
  } catch {
    return ['throws'];
  }
  const checked = checkPlan(m.plan, shipped.plan, {
    catalog,
    bindings: peerBindingContext(),
    commitment: { step: undefined, routeOf: D34_ROUTE },
    copy,
    originalFields: [],
  });
  if (!checked.ok) errs.push(`plan fails the compiler: ${checked.errors.map((e) => e.detail).join('; ')}`);
  if (JSON.stringify(m.plan).includes(CANARY)) errs.push('peer text in the plan');
  const tree = shownCheck(m, errs);
  const blob = JSON.stringify([m.data, tree]);
  if (blob.includes(PAYLOAD)) errs.push('content that is not adapted is shown');

  const list = componentsOf(presentation);
  const comps = (list ?? []).filter((c): c is Record<string, unknown> => obj(c) && c['display'] !== false);
  for (const kind of NOT_ADAPTED) {
    if (comps.some((c) => c['kind'] === kind) && !m.unadapted.includes(kind)) errs.push(`${kind} is dropped without being listed`);
  }
  if (list === undefined && !m.unadapted.includes('unknown')) errs.push('a non-presentation is not listed');
  if (comps.some((c) => !['info', 'report', 'choice', 'confirm', ...NOT_ADAPTED].includes(String(c['kind']))) && !m.unadapted.includes('unknown')) {
    errs.push('an unknown kind is dropped without being listed');
  }
  if (m.unadapted.length > 0 && !JSON.stringify(m.plan).includes('peer.couldNotAdapt')) errs.push('unadapted content has no heading');
  if (m.unadapted.length === 0 && JSON.stringify(m.plan).includes('peer.couldNotAdapt')) errs.push('a heading for nothing');

  for (const t of [...m.data.blocks, ...m.data.more]) {
    if (t.length > PEER_TEXT_MAX_CHARS) errs.push('a block is longer than one block');
    if (compact(t) === '' && t !== '') errs.push('a blank block');
  }
  const expected = comps.filter((c) => ['info', 'report', 'confirm', 'choice'].includes(String(c['kind']))).flatMap(wanted).join('');
  const want = counts(compact(expected));
  const shown = counts(compact([...m.data.blocks, ...m.data.more].join('')));
  // Nothing is ever invented; and nothing is lost unless the screen says some parts did not fit (D-149).
  if ([...shown].some(([c, n]) => n > (want.get(c) ?? 0))) errs.push('text is invented');
  if (!m.unadapted.includes('part') && [...want].some(([c, n]) => (shown.get(c) ?? 0) !== n)) errs.push('text is lost without being listed');
  const total = [...m.data.blocks, ...m.data.more, ...m.data.options.map((o) => o.label)].reduce((n, t) => n + t.length, 0);
  if (total > PEER_TOTAL_MAX_CHARS) errs.push('more peer text than the total allows');
  if (m.data.more.length > 0 && !m.plan.moreDetails.includes('peer.more')) errs.push('long text hides without a disclosure');

  const kinds = m.plan.nodes.map((n) => n.c);
  const choices = kinds.filter((c) => c === 'ss-choice-cards' || c === 'ss-choice-list');
  if (choices.length !== (m.data.options.length > 0 ? 1 : 0)) errs.push('choices do not match the options');
  const wantC = m.data.options.length <= PEER_CHOICE_CARDS_MAX ? 'ss-choice-cards' : 'ss-choice-list';
  if (m.data.options.length > 0 && choices[0] !== wantC) errs.push('wrong choice component for the count');
  if (m.data.options.length > PEER_OPTIONS_MAX) errs.push('more options than the limit');
  if (m.choiceComponent !== undefined && m.data.options.length === 0) errs.push('a choice component with no choice');
  const first = m.plan.nodes[0];
  if (first?.c !== 'ss-heading' || first.level !== 1 || first.text !== 'peer.heading') errs.push('the screen is not named after the peer');
  if ([...m.data.name].length > PEER_NAME_MAX_CHARS) errs.push('the peer name is not clipped');
  if (tree !== undefined && all(tree).some((t) => t.tag !== 'div' && !t.tag.startsWith('ss-'))) errs.push('an element outside the catalog');

  const again = JSON.stringify(map(input(presentation), CTX));
  if (again !== JSON.stringify(m)) errs.push('not repeatable');
  return errs;
}
