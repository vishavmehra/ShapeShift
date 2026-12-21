// The CRUSE mapper's contract (technical-doc §13, api-contracts §10H, decision D-132). What goes in
// is a peer's presentation as the runtime hands it over in the `presentation_proposal` trace note;
// what comes out is a ScreenPlan that holds copy keys and bindings only, the data those bindings
// read, and the kinds of content the mapper could not adapt. Peer text lives in `data`, never in
// the plan (R4).
import type { ClassId, ScreenPlan, StepId } from '../types';

/**
 * Kinds of content that end up under "Content we could not adapt". `part` is a piece of a kind the
 * mapper does read (an option with no label, a second choice, a field that is not text).
 */
export const UNADAPTED_KINDS = ['table', 'chart', 'form', 'html', 'action', 'unknown', 'part'] as const;
export type UnadaptedKind = (typeof UNADAPTED_KINDS)[number];

/** Name of the one data record the mapped plan reads: every binding starts `$data.peer.`. */
export const PEER_DATA = 'peer';

export interface PeerInput {
  /** Where the presentation came from (the trace note's `origin`). Shown only if there is no name. */
  readonly origin: string;
  /** The peer's display name (a `link_labels` entry). */
  readonly name: string;
  /** `presentation` of the trace note. Untrusted: any value is allowed. */
  readonly presentation: unknown;
}

export interface MapContext {
  /** Catalog version the plan is pinned to. */
  readonly catalog: string;
  readonly class: ClassId;
  readonly step: StepId;
  /**
   * The two separators a screen needs between pieces of peer text. They come from the copy table
   * (`peer.join.field`, `peer.join.option`) because a visible character belongs to the copy table
   * (R12); the mapper holds no visible string of its own.
   */
  readonly join: { readonly field: string; readonly option: string };
}

/** One choice the visitor can pick. `id` is the position in the peer's own `options` list. */
export type PeerOption = {
  readonly id: string;
  /** Shown: title (or value), subtitle and meta, joined. */
  readonly label: string;
  /** The peer's own words, for the reply that names the pick (empty when absent). */
  readonly title: string;
  readonly value: string;
};

/** Everything the mapped plan's bindings read, under `$data.peer`. */
export type PeerData = {
  readonly name: string;
  /** Readable text, one entry per block, each at most `PEER_TEXT_MAX_CHARS`. */
  readonly blocks: readonly string[];
  /** The rest of any text that was too long, in order; shown under "More". */
  readonly more: readonly string[];
  readonly options: readonly PeerOption[];
};

export interface MappedPeer {
  readonly plan: ScreenPlan;
  readonly data: PeerData;
  /** Distinct kinds, in the order of `UNADAPTED_KINDS`. */
  readonly unadapted: readonly UnadaptedKind[];
  /** `id` of the peer's choice component, when it has one: the reply to a pick names it (runtime `interaction.componentId`). */
  readonly choiceComponent?: string;
}
