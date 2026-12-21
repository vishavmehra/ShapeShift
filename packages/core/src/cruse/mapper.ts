// CRUSE mapper (technical-doc §13, PR-14, decision D-132). Turns one peer presentation into a
// ScreenPlan of catalog components. PURE: no DOM, no storage, no model, no runtime import (R1, R2).
// The plan holds copy keys and bindings; the peer's words are in `data` and reach the DOM only as
// bound text (R4). Never throws: whatever the peer sends, the result is a plan.
import { PEER_CHOICE_CARDS_MAX, PEER_NAME_MAX_CHARS } from '../config/thresholds';
import type { BindingPath, CopyKey, ScreenNode, ScreenPlan } from '../types';
import { componentsOf, emptyReading, readComponent } from './read';
import type { Reading } from './read';
import { PEER_DATA, UNADAPTED_KINDS } from './types';
import type { MapContext, MappedPeer, PeerData, PeerInput, UnadaptedKind } from './types';

const key = (k: string): CopyKey => k as CopyKey;
const at = (leaf: string): BindingPath => `$data.${PEER_DATA}.${leaf}` as BindingPath;
const flow = (name: string): BindingPath => `$flow.${name}` as BindingPath;

const name = (i: PeerInput): string => [...(i.name.trim() === '' ? i.origin : i.name.trim())].slice(0, PEER_NAME_MAX_CHARS).join('');

function choiceNode(count: number): ScreenNode {
  const bind = { action: flow('choose') };
  if (count <= PEER_CHOICE_CARDS_MAX) {
    const item = { title: '$item.label' as BindingPath, lines: [], button: key('action.choose.label') };
    return { c: 'ss-choice-cards', bind, items_from: at('options'), headingLevel: 2, item };
  }
  const item = { value: '$item.id' as BindingPath, label: '$item.label' as BindingPath };
  return { c: 'ss-choice-list', legend: key('peer.choose.legend'), mode: 'immediate', bind: { ...bind, field: 'peerChoice' }, items_from: at('options'), item };
}

function unadaptedNodes(kinds: readonly UnadaptedKind[]): ScreenNode[] {
  if (kinds.length === 0) return [];
  return [
    { c: 'ss-heading', level: 2, text: key('peer.couldNotAdapt') },
    ...kinds.map((k): ScreenNode => ({ c: 'ss-text-block', text: key(`peer.unadapted.${k}`) })),
  ];
}

function nodesOf(r: Reading, kinds: readonly UnadaptedKind[]): ScreenNode[] {
  const nodes: ScreenNode[] = [{ c: 'ss-heading', level: 1, text: key('peer.heading'), params: { P1: at('name') } }];
  if (r.blocks.length > 0) nodes.push({ c: 'ss-text-block', text: at('blocks') }); // a list: one block per entry
  if (r.options.length > 0) nodes.push(choiceNode(r.options.length));
  if (r.more.length > 0) nodes.push({ c: 'ss-more-details', text: key('peer.more'), count: '$hidden.count' as BindingPath, params: { N1: '$hidden.count' as BindingPath } });
  return [...nodes, ...unadaptedNodes(kinds)];
}

export function mapPeer(input: PeerInput, ctx: MapContext): MappedPeer {
  const r = emptyReading();
  const components = componentsOf(input.presentation);
  if (components === undefined) r.unadapted.add('unknown');
  else for (const c of components) readComponent(c, r, ctx);
  // A screen with nothing on it and nothing listed would say nothing at all: say so.
  if (r.blocks.length + r.options.length === 0 && r.unadapted.size === 0) r.unadapted.add('unknown');
  const unadapted = UNADAPTED_KINDS.filter((k) => r.unadapted.has(k));
  const data: PeerData = { name: name(input), blocks: r.blocks, more: r.more, options: r.options };
  const plan: ScreenPlan = {
    v: 1,
    catalog: ctx.catalog,
    step: ctx.step,
    class: ctx.class,
    nodes: nodesOf(r, unadapted),
    moreDetails: r.more.length > 0 ? [`${PEER_DATA}.more`] : [],
    source: 'live',
  };
  return { plan, data, unadapted, ...(r.choice.component === undefined ? {} : { choiceComponent: r.choice.component }) };
}
