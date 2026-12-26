// One plan node to one catalog element (as a Tree). The solver and CRUSE decide WHAT is on a screen;
// this only maps node fields to the attributes and properties each component documents
// (catalog/ss-*.ts headers). Controls carry `data-ss-action` and `data-ss-field` so the intent layer
// can turn a tap into a FlowStore event; no values, only action and field names.
import type { BindingPath, CopyKey, ItemTemplate, JsonValue, RowTemplate, ScreenNode, TextRef } from '../../types';
import { flowActionName, isBindingPath, isCards, isVaultPath, lastSegment } from '../plan-walk';
import type { RenderEnv, Texts } from './texts';
import { prefillOf } from './prefill';
import { el } from './tree';
import type { Tree } from './tree';
import { fault, readBinding, walk } from './values';
import type { Scope } from './values';

/** The id of the reason a paused button points at (`described-by`, B-129). One per screen. */
export const UNSURE_REASON_ID = 'ss-unsure-reason';

export interface BuildCtx {
  readonly env: RenderEnv;
  readonly texts: Texts;
}

/** Options a limited list or card set could not show; the next `ss-more-details` must carry them. */
export interface Overflow {
  readonly tree: Tree;
  readonly count: number;
}
export interface Built {
  readonly tree: Tree;
  /** More siblings to draw right after `tree` (a bound list of strings is one block per item, D-99). */
  readonly after?: readonly Tree[];
  readonly overflow?: Overflow;
}

/** A copy key slot the schema types as a key only; a binding there is a malformed plan. */
export const keyOf = (ref: TextRef | undefined): CopyKey =>
  ref !== undefined && !isBindingPath(ref) ? ref : fault('a text slot needs a copy key');

const action = (node: ScreenNode): string | undefined => flowActionName(node.bind?.action);

function listOf(node: ScreenNode, c: BuildCtx): readonly JsonValue[] {
  if (node.items_from === undefined) return [];
  const v = readBinding(node.items_from, c.env.data, {});
  if (v === undefined) return fault(`no data for ${lastSegment(node.items_from)}`);
  return Array.isArray(v) ? (v as readonly JsonValue[]) : fault(`${lastSegment(node.items_from)} is not a list`);
}

const idOf = (item: JsonValue, index: number): string => {
  const id = walk(item, ['id']);
  return typeof id === 'string' || typeof id === 'number' ? String(id) : String(index);
};

function cardItems(t: ItemTemplate, rows: readonly JsonValue[], from: number, c: BuildCtx) {
  return rows.map((item, i) => {
    const opts = { scope: { item } };
    return {
      value: idOf(item, from + i),
      title: c.texts.ref(t.title, opts),
      lines: t.lines.map((k) => c.texts.key(k, opts)),
      button: c.texts.key(t.button, opts),
    };
  });
}

function rowItems(t: RowTemplate, rows: readonly JsonValue[], c: BuildCtx) {
  return rows.map((item) => {
    const scope: Scope = { item };
    const value = readBinding(t.value, c.env.data, scope);
    if (typeof value !== 'string' && typeof value !== 'number') fault(`no value for ${lastSegment(t.value)}`);
    return { value: String(value), label: c.texts.ref(t.label, { scope }), ...detailsOf(t, item, c) };
  });
}

/** A row's disclosure, if the template has one and the shell joined this item's details (never a fault when it has not: the row is still a row). */
function detailsOf(t: RowTemplate, item: JsonValue, c: BuildCtx): { details?: { text: string; lines: string[] } } {
  const record = t.details === undefined ? undefined : walk(item, ['details']);
  if (t.details === undefined || typeof record !== 'object' || record === null || Array.isArray(record)) return {};
  const scope: Scope = { item: record }; // inside the disclosure `$item` is the details record
  return { details: { text: c.texts.key(t.details.text, { scope }), lines: t.details.lines.flatMap((l) => c.texts.refLines(l, { scope })) } };
}

/** The core copy line for a list with no rows (design-doc §18 "Empty"). */
export const EMPTY_KEY = 'state.empty' as CopyKey;

/** Rows that fit under `limit`, the rest as an overflow of the same component. */
function collection(node: ScreenNode, attrs: Tree['attrs'], c: BuildCtx): Built {
  const rows = listOf(node, c);
  // Empty state (design-doc §18): a list with nothing in it says so in words, never a blank list. Back stays in the footer.
  if (rows.length === 0 && c.env.copy.entries.has(EMPTY_KEY)) return { tree: el('ss-text-block', { text: c.texts.key(EMPTY_KEY), 'data-ss-empty': true }) };
  const shown = node.limit === undefined ? rows : rows.slice(0, node.limit);
  const rest = rows.slice(shown.length);
  const make = (part: readonly JsonValue[], from: number): unknown =>
    isCards(node.item) ? cardItems(node.item, part, from, c) : node.item === undefined ? [] : rowItems(node.item, part, c);
  const withItems = (part: readonly JsonValue[], from: number): Tree => ({ tag: node.c, attrs, props: { items: make(part, from) } });
  return {
    tree: withItems(shown, 0),
    ...(rest.length > 0 ? { overflow: { tree: withItems(rest, shown.length), count: rest.length } } : {}),
  };
}

function bound(v: number | BindingPath | undefined, c: BuildCtx): string | undefined {
  if (v === undefined) return undefined;
  const value = typeof v === 'number' ? v : readBinding(v, c.env.data, {});
  return typeof value === 'number' || typeof value === 'string' ? String(value) : undefined;
}

function review(node: ScreenNode, heading: boolean, c: BuildCtx): Tree {
  const opts = { params: node.params };
  const changes: Record<string, string> = {};
  const groups = (node.groups ?? []).map((g) => {
    if (g.change !== undefined) changes[g.id] = flowActionName(g.change.action) ?? fault('review change needs a flow action');
    return {
      id: g.id,
      ...(g.label === undefined ? {} : { label: c.texts.key(g.label, opts) }),
      // One line per item of a list value, each under the same term (D-99).
      lines: g.lines.flatMap((l) => {
        const term = c.texts.key(l.term, opts);
        if (isVaultPath(l.value)) {
          if (l.kind === 'price' || l.kind === 'total') fault('a vault value is not a price');
          return [{ term, value: c.texts.vault(l.value as BindingPath) }];
        }
        const values = isBindingPath(l.value) ? c.texts.boundLines(l.value, {}, l.kind === 'price' || l.kind === 'total') : [c.texts.key(l.value, opts)];
        return values.map((value) => ({ term, value, ...(l.kind === undefined ? {} : { kind: l.kind }) }));
      }),
      ...(g.change === undefined ? {} : { changeLabel: c.texts.key(g.change.label, opts) }),
    };
  });
  const attrs = {
    heading: heading && node.text !== undefined ? c.texts.key(keyOf(node.text), opts) : undefined,
    'data-ss-change': Object.keys(changes).length > 0 ? JSON.stringify(changes) : undefined,
  };
  return el('ss-review', attrs, { props: { groups } });
}

/** `ss-chart` (0.4.0): the bound data goes to the element as it is, as a property and never as markup; the element draws the summary, the drawing and the table. */
function chart(node: ScreenNode, c: BuildCtx): Tree {
  const opts = { params: node.params };
  const path = node.data ?? fault('chart without data');
  const data = readBinding(path, c.env.data, {});
  if (data === undefined) return fault(`no data for ${lastSegment(path)}`);
  const attrs = {
    caption: c.texts.key(keyOf(node.caption), opts),
    summary: node.summary === undefined ? undefined : c.texts.ref(node.summary, opts),
    category: node.category === undefined ? undefined : c.texts.key(node.category, opts),
  };
  return el('ss-chart', attrs, { props: { data } });
}

/** The key of the catalog copy that names the per-block read-aloud button (it is the speech toggle's own label). */
export const READ_BLOCK_KEY = 'speech.toggle' as CopyKey;

/** A hidden read-aloud button for the block drawn just before it; none when the copy table has no such key. */
function readBlock(c: BuildCtx): Tree[] {
  if (!c.env.copy.entries.has(READ_BLOCK_KEY)) return [];
  return [el('ss-button', { label: c.texts.key(READ_BLOCK_KEY), variant: 'secondary', 'data-ss-read-block': true, hidden: true })];
}

export function buildNode(node: ScreenNode, c: BuildCtx, reviewHeading: boolean): Built {
  const t = c.texts;
  const opts = { params: node.params };
  const label = node.label === undefined ? undefined : t.key(node.label, opts);
  const hint = node.hint === undefined ? undefined : t.key(node.hint, opts);
  const field = node.bind?.field;
  const input = { label, hint, name: field, 'data-ss-field': field, required: node.required === true, value: prefillOf(node.c, field, c.env) };
  switch (node.c) {
    case 'ss-heading':
      return { tree: el('ss-heading', { level: String(node.level ?? 2), text: t.key(keyOf(node.text), opts), lang: t.langOf(keyOf(node.text)) }) };
    case 'ss-text-block': {
      const ref = node.text ?? fault('text block without text');
      // TD-45: text that is the original copy because a model wording was refused says so, so it can be read aloud on request.
      const texts = t.refLines(ref, opts);
      const original = !isBindingPath(ref) && t.fellBack(ref); // after the lines: `fellBack` is known once the key is resolved
      const lang = isBindingPath(ref) ? undefined : t.langOf(ref); // WCAG 3.1.2: an English stand-in on a page in another language says so
      const blocks = texts.map((text) => el('ss-text-block', { text, 'data-ss-original': original ? true : undefined, lang }));
      const [first, ...rest] = blocks;
      if (first === undefined) return fault('text block without text');
      // One hidden "Read aloud" button after each block (B5); the speech code shows it, so the audit sees it here.
      return { tree: first, after: [...readBlock(c), ...rest.flatMap((b) => [b, ...readBlock(c)])] };
    }
    case 'ss-button':
      // After "We could not check" the button of the unresolved action stays but is paused, and says why (B-129; the flow refuses it anyway, R3).
      const paused = action(node) !== undefined && action(node) === c.env.chrome?.unsure;
      return { tree: el('ss-button', { label, variant: node.variant, 'full-width': node.fullWidth === true, 'data-ss-action': action(node), lang: node.label === undefined ? undefined : t.langOf(node.label), disabled: paused ? true : undefined, 'described-by': paused ? UNSURE_REASON_ID : undefined }) };
    case 'ss-text':
      return { tree: el('ss-text', { ...input, type: node.type, autocomplete: node.autocomplete, multiline: node.multiline === true }) };
    case 'ss-stepper':
      return { tree: el('ss-stepper', { ...input, min: bound(node.min, c), max: bound(node.max, c) }) };
    case 'ss-date':
      return { tree: el('ss-date', { ...input, min: bound(node.min, c), max: bound(node.max, c) }) };
    case 'ss-choice-list': {
      const attrs = { ...input, label: undefined, legend: node.legend === undefined ? undefined : t.key(node.legend, opts), mode: node.mode, 'data-ss-action': action(node) };
      if (node.options !== undefined) {
        const items = node.options.map((o) => ({ value: o.value, label: t.key(o.label) }));
        return { tree: el('ss-choice-list', attrs, { props: { items } }) };
      }
      return collection(node, el('ss-choice-list', attrs).attrs, c);
    }
    case 'ss-choice-cards':
      return collection(node, el('ss-choice-cards', { 'heading-level': node.headingLevel === undefined ? undefined : String(node.headingLevel), 'data-ss-action': action(node), 'data-ss-field': field }).attrs, c);
    case 'ss-review':
      return { tree: review(node, reviewHeading, c) };
    case 'ss-chart':
      return { tree: chart(node, c) };
    case 'ss-error-summary':
      return { tree: el('ss-error-summary', { heading: t.key(keyOf(node.text)) }) };
    case 'ss-status':
      return { tree: el('ss-status') };
    default:
      return fault(`no renderer for ${node.c}`);
  }
}

