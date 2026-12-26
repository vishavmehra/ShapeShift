// Read-only views of a ScreenPlan shared by the invariants: which copy keys, actions and data
// bindings a node uses, and which data fields a plan puts on screen. Node shapes follow
// catalog.schema.json 0.2.0 (D-45). PURE.
import type {
  BindingPath,
  CopyEntry,
  CopyKey,
  ItemTemplate,
  ScreenNode,
  ScreenPlan,
} from '../types';
import { distinctTokenIds } from '../text/placeholders';

export type CopyMap = ReadonlyMap<CopyKey, CopyEntry>;

export const isBindingPath = (s: string): s is BindingPath => /^\$(data|flow|item|hidden|vault)\./.test(s);
/** `$vault.<field>` (D-111): a personal value drawn in a review line, read from the vault at render time. */
export const isVaultPath = (s: string): boolean => s.startsWith('$vault.');
export const lastSegment = (path: string): string => path.slice(path.lastIndexOf('.') + 1);

/** `$flow.book_room` to `book_room`; anything else to `undefined`. */
export function flowActionName(path: BindingPath | undefined): string | undefined {
  return path?.startsWith('$flow.') === true ? path.slice('$flow.'.length) : undefined;
}

/** Raw strings of the slots of one node. `strict` slots hold copy keys only; `loose` slots may hold a binding. */
export interface Slots {
  readonly strict: readonly string[];
  readonly loose: readonly string[];
}

const some = <T>(xs: readonly (T | undefined)[]): T[] => xs.filter((x): x is T => x !== undefined);
export const isCards = (item: ScreenNode['item']): item is ItemTemplate => item !== undefined && 'lines' in item;

/** Node-level text. `ss-text-block` text may be a copy key or a data binding (catalog schema). */
export function nodeSlots(node: ScreenNode): Slots {
  const own = some([node.label, node.legend, node.hint, node.caption, node.category]);
  // `ss-chart` (0.4.0): caption and category are copy keys; the summary is a copy key or bound text, so it is loose.
  return node.c === 'ss-text-block'
    ? { strict: own, loose: some([node.text]) }
    : { strict: [...own, ...some([node.text])], loose: some([node.summary]) };
}

/** Review lines, change controls and fixed options: filled by the node's own `params`. */
export function lineSlots(node: ScreenNode): Slots {
  const groups = node.groups ?? [];
  return {
    strict: [
      ...groups.flatMap((g) => [...g.lines.map((l) => l.term), ...some([g.label, g.change?.label])]),
      ...(node.options ?? []).map((o) => o.label),
    ],
    loose: groups.flatMap((g) => g.lines.map((l) => l.value)),
  };
}

/** The repeated item template: filled from `$item.<name>`. */
export function itemSlots(node: ScreenNode): Slots {
  const item = node.item;
  if (item === undefined) return { strict: [], loose: [] };
  // A list row's disclosure (0.4.0): its summary is a copy key, its lines a copy key or a `$item` binding each.
  return isCards(item)
    ? { strict: [...item.lines, item.button], loose: [item.title] }
    : { strict: item.details === undefined ? [] : [item.details.text], loose: [item.label, ...(item.details?.lines ?? [])] };
}

const keysOf = (s: Slots): CopyKey[] => [...s.strict, ...s.loose].filter((x) => !isBindingPath(x)) as CopyKey[];
/** Keys whose tokens the node's `params` must fill. */
export const fillKeys = (node: ScreenNode): CopyKey[] => [...keysOf(nodeSlots(node)), ...keysOf(lineSlots(node))];
export const itemKeys = (node: ScreenNode): CopyKey[] => keysOf(itemSlots(node));
export const allKeys = (node: ScreenNode): CopyKey[] => [...fillKeys(node), ...itemKeys(node)];

/** Flow actions the node can fire: its binding and each review "Change" control. */
export const actionPaths = (node: ScreenNode): BindingPath[] =>
  some([node.bind?.action, ...(node.groups ?? []).map((g) => g.change?.action)]);

/** A control's label key and the flow action it fires (I7). */
export interface Control {
  readonly key: CopyKey;
  readonly action: string | undefined;
}

export function controls(node: ScreenNode): Control[] {
  const bound = flowActionName(node.bind?.action);
  const out: Control[] = [];
  if (node.c === 'ss-button' && node.bind !== undefined && node.label !== undefined) {
    out.push({ key: node.label, action: bound });
  }
  if (isCards(node.item) && node.bind !== undefined) out.push({ key: node.item.button, action: bound });
  for (const g of node.groups ?? []) {
    if (g.change !== undefined) out.push({ key: g.change.label, action: flowActionName(g.change.action) });
  }
  return out;
}

/** Every binding that reads data (`$data`, `$item`, `$hidden`, `$vault`), for the type check of I2. */
export function dataPaths(node: ScreenNode): BindingPath[] {
  const item = node.item;
  const raw: (string | undefined)[] = [
    ...Object.values(node.params ?? {}),
    node.items_from,
    node.count,
    node.data,
    ...[node.min, node.max].map((b) => (typeof b === 'string' ? b : undefined)),
    ...nodeSlots(node).loose,
    ...lineSlots(node).loose,
    ...itemSlots(node).loose,
    item !== undefined && !isCards(item) ? item.value : undefined,
  ];
  return some(raw).filter((p): p is BindingPath => isBindingPath(p) && !p.startsWith('$flow.'));
}

const dataLeaf = (p: string): string[] => (p.startsWith('$data.') || p.startsWith('$item.') || isVaultPath(p) ? [lastSegment(p)] : []);

/**
 * Data fields the plan puts on screen, by leaf name (the convention of I6 and I8). With a copy
 * map, a `params` binding counts only if its token appears in the node's own text, so a value
 * bound but never rendered does not count as shown.
 */
export function shownFields(plan: ScreenPlan, copy?: CopyMap): Set<string> {
  const out = new Set<string>();
  for (const node of plan.nodes) {
    const rendered = copy === undefined ? undefined : new Set<string>(fillKeys(node).flatMap((k) => distinctTokenIds(copy.get(k)?.text ?? '')));
    for (const [id, path] of Object.entries(node.params ?? {})) {
      if (rendered === undefined || rendered.has(id)) dataLeaf(path).forEach((f) => out.add(f));
    }
    if (node.bind?.field !== undefined) out.add(node.bind.field);
    if (node.data !== undefined) dataLeaf(node.data).forEach((f) => out.add(f)); // a chart draws and tabulates what it is bound to
    // Data shown directly: bound text, review values, card titles and list labels.
    for (const slot of [...nodeSlots(node).loose, ...lineSlots(node).loose, ...itemSlots(node).loose]) {
      if (isBindingPath(slot)) dataLeaf(slot).forEach((f) => out.add(f));
    }
    // Item copy is filled from `$item.<name>` for each name in the entry's params.
    for (const key of itemKeys(node)) for (const name of copy?.get(key)?.params ?? []) out.add(name);
  }
  return out;
}
