// Steward request contract (api-contracts §10K; privacy.md §10C). The tag is the only
// presentation signal that leaves the device, and only visibly. Length limits (tag 40, request
// 140) live in thresholds.ts.
import type { PresetFamily } from './profile';
import type { Brand } from './primitives';

/** Language-region, for example `en-IN`. */
export type RegionLocale = `${string}-${string}`;

/** `[preset: <lean|large-simple|one-step>, <ll-CC>] ` including the trailing space. */
export type StewardTag = `[preset: ${PresetFamily}, ${RegionLocale}] `;

/**
 * The task sentence, built from the directory's action templates (for example
 * `Show rooms for 2 nights from 14 March for 2 guests`). Never contains profile values or PII.
 */
export type StewardTask = Brand<string, 'StewardTask'>;

/** The full text sent to a peer: the tag (or nothing when sharing is off) then the task. */
export type StewardRequestText = Brand<string, 'StewardRequestText'>;

export interface StewardRequest {
  /** Empty string when the visitor turned sharing off. */
  readonly tag: StewardTag | '';
  readonly task: StewardTask;
}
