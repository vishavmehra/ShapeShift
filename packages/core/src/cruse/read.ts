// Reads the CRUSE kinds the mapper adapts in P0 (decision D-132): info, report, choice, confirm.
// Field names follow the pinned runtime (`runtime/cruse.js` `validComponent`, `runtime/ui.js`
// `renderWidget`), not the draft table in api-contracts §10H (`DOCS TO UPDATE`). Every other kind is
// recorded as not adapted. Text is data: nothing here builds markup, and nothing is trusted.
import { PEER_OPTIONS_MAX, PEER_TEXT_MAX_CHARS, PEER_TOTAL_MAX_CHARS } from '../config/thresholds';
import { chunkText, isBlank } from './chunk';
import type { MapContext, PeerOption, UnadaptedKind } from './types';

/** What a presentation has been read into so far. */
export interface Reading {
  readonly blocks: string[];
  readonly more: string[];
  readonly options: PeerOption[];
  readonly unadapted: Set<UnadaptedKind>;
  /** Characters of peer text shown so far, against `PEER_TOTAL_MAX_CHARS` (D-149). */
  readonly spent: { used: number; full: boolean };
  /** The shown choice's component id, for the reply that answers it. */
  readonly choice: { component?: string };
}

export const emptyReading = (): Reading => ({ blocks: [], more: [], options: [], unadapted: new Set(), spent: { used: 0, full: false }, choice: {} });

/** Room left for text. Once something did not fit, nothing after it is shown: the screen is a prefix of what the peer sent. */
const room = (r: Reading): number => (r.spent.full ? 0 : PEER_TOTAL_MAX_CHARS - r.spent.used);

/** Takes `n` characters of the total, or says it is full and lists what is left out under `part`. */
function spend(r: Reading, n: number): boolean {
  if (n > room(r)) {
    r.spent.full = true;
    r.unadapted.add('part');
    return false;
  }
  r.spent.used += n;
  return true;
}

type Obj = { readonly [key: string]: unknown };
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const NOT_ADAPTED: ReadonlySet<string> = new Set<UnadaptedKind>(['table', 'chart', 'form', 'html', 'action']);

/** Text the runtime would show for a value: a string, or a finite number as its digits. Else nothing. */
function textOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v.replace(/\r\n?/g, '\n'); // a lone carriage return is not shown by code, it is a line break
  return typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
}

/** One block of readable text; what does not fit in one block goes to `more`, in order; what does not fit in the total is listed, not shown. */
function addText(r: Reading, text: string): void {
  // Nothing past the total can be shown, so no more than that is cut into blocks.
  // ponytail: a long run of blanks ahead of the last words can make them count as left out when they would have fit; it errs toward listing.
  const limit = room(r) + PEER_TEXT_MAX_CHARS;
  const chunks = chunkText(text.slice(0, limit), PEER_TEXT_MAX_CHARS).filter((c) => !isBlank(c));
  for (const [i, chunk] of chunks.entries()) {
    if (!spend(r, chunk.length)) return;
    (i === 0 ? r.blocks : r.more).push(chunk);
  }
  if (text.length > limit && !isBlank(text.slice(limit))) spend(r, Infinity);
}

function addInfo(c: Obj, r: Reading, ctx: MapContext): void {
  if (!isObj(c['fields'])) return void r.unadapted.add('part');
  for (const [name, v] of Object.entries(c['fields'])) {
    const value = textOf(v);
    if (value === undefined) r.unadapted.add('part'); // a list, an object, a boolean: not text
    else addText(r, `${name}${ctx.join.field}${value}`);
  }
}

/** A card or row label: title (or value), subtitle, meta. `undefined` when there is nothing to name it by. */
function labelOf(o: Obj, ctx: MapContext): string | undefined {
  const head = textOf(o['title']) ?? textOf(o['value']);
  if (head === undefined || isBlank(head)) return undefined;
  const rest = [textOf(o['subtitle']), textOf(o['meta'])].filter((s): s is string => s !== undefined && !isBlank(s));
  return [head, ...rest].join(ctx.join.option);
}

function addChoice(c: Obj, r: Reading, ctx: MapContext): void {
  const list: unknown = c['options'];
  // One set of choices per screen: a second set is shown as not adapted rather than mixed in.
  if (r.options.length > 0 || !Array.isArray(list)) return void r.unadapted.add('part');
  const words = (v: unknown): string => chunkText(textOf(v) ?? '', PEER_TEXT_MAX_CHARS)[0] ?? ''; // the reply names the pick in the peer's own words
  for (const [i, o] of (list as readonly unknown[]).entries()) {
    if (r.spent.full || r.options.length >= PEER_OPTIONS_MAX) return void r.unadapted.add('part'); // the rest is listed, not shown
    const label = isObj(o) ? labelOf(o, ctx) : undefined;
    if (!isObj(o) || label === undefined) {
      r.unadapted.add('part');
      continue;
    }
    const [shown = label, ...rest] = chunkText(label, PEER_TEXT_MAX_CHARS);
    if (rest.length > 0) r.unadapted.add('part'); // the label is longer than one block: its tail is not shown
    if (!spend(r, shown.length)) return;
    r.options.push({ id: String(i), label: shown, title: words(o['title']), value: words(o['value']) });
  }
  const id = c['id'];
  if (r.options.length > 0 && typeof id === 'string' && id.length <= PEER_TEXT_MAX_CHARS && /^[\w.-]+$/.test(id)) r.choice.component = id;
}

/** Reads one component into `r`. A component that is not an object, or names no known kind, is `unknown`. */
export function readComponent(c: unknown, r: Reading, ctx: MapContext): void {
  if (!isObj(c)) return void r.unadapted.add('unknown');
  if (c['display'] === false) return; // the peer asked for it not to be shown
  const kind = c['kind'];
  if (typeof kind !== 'string') return void r.unadapted.add('unknown');
  if (NOT_ADAPTED.has(kind)) return void r.unadapted.add(kind as UnadaptedKind);
  if (kind !== 'info' && kind !== 'report' && kind !== 'choice' && kind !== 'confirm') return void r.unadapted.add('unknown');
  for (const head of [c['title'], c['description']]) {
    const t = textOf(head);
    if (t !== undefined) addText(r, t);
  }
  if (kind === 'info') addInfo(c, r, ctx);
  else if (kind === 'choice') addChoice(c, r, ctx);
  else {
    const body = textOf(c[kind === 'report' ? 'markdown' : 'confirmText']);
    if (body === undefined) r.unadapted.add('part');
    else addText(r, body);
  }
}

/** The components of a presentation, or `undefined` when it is not one this mapper reads (a version it does not know, or no components). */
export function componentsOf(presentation: unknown): readonly unknown[] | undefined {
  if (!isObj(presentation)) return undefined;
  if (Object.hasOwn(presentation, 'version') && presentation['version'] !== 1) return undefined;
  const list = presentation['components'];
  if (Array.isArray(list)) return list;
  return typeof presentation['kind'] === 'string' ? [presentation] : undefined; // the runtime also accepts one bare component
}
