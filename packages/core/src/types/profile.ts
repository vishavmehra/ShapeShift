// NeedsProfile v1 (api-contracts §2, §10A; technical-doc §3.1). Local only, under 2 KB.
// Never contains names, emails, free text or diagnoses, and never leaves the device except as a
// preset family tag (steward.ts).
import type { IsoDate } from './primitives';

/** All 16 presets (config-and-thresholds §10). Named by what they do, not by condition. */
export const PRESET_IDS = [
  'screen-reader',
  'keyboard-fast',
  'large-simple',
  'large-simple-hi',
  'one-step',
  'one-step-hi',
  'bright-sun',
  'one-hand',
  'second-language',
  'plain-words',
  'low-vision-zoom',
  'high-contrast',
  'read-aloud',
  'hands-free-head',
  'voice-first',
  'calm',
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

/**
 * The only presentation signal that may leave the device (CLAUDE.md §11), as the three-family
 * tag in `[preset: lean|large-simple|one-step, ll-CC] `. Not the same set as `PresetId`.
 */
export const PRESET_FAMILIES = ['lean', 'large-simple', 'one-step'] as const;
export type PresetFamily = (typeof PRESET_FAMILIES)[number];

/** How a visitor gives input. technical-doc §4.1 calls it `Modality`; renamed to avoid
 * clashing with StructClass.modality. */
export type InputModality = 'touch' | 'keyboard' | 'voice' | 'head' | 'switch';

export type NeedSource = 'user' | 'measured' | 'browser';

export interface Need<T> {
  readonly value: T;
  readonly src: NeedSource;
}

/** Fitts' law fit: movement time = a + b * ID, with an error rate. */
export interface PointerAbility {
  readonly a: number;
  readonly b: number;
  readonly errorRate: number;
}

/** The fixed list of need keys and the value each carries. */
export interface NeedValues {
  readonly 'perception.visual': 'full' | 'low-vision' | 'none';
  readonly 'perception.auditory': 'full' | 'limited' | 'none';
  readonly 'motor.pointer': PointerAbility;
  readonly 'motor.input': readonly InputModality[];
  readonly 'cognition.chunking': 'one' | 'few' | 'all';
  readonly 'cognition.memory_support': boolean;
  /** BCP-47, pattern `^[a-z]{2}(-[A-Z]{2})?$`. */
  readonly 'language.read': string;
  readonly 'literacy.level': 'standard' | 'plain';
  /** 1.0 to 4.0. */
  readonly 'presentation.text_scale': number;
  readonly 'presentation.contrast': 'normal' | 'high';
  readonly 'presentation.motion': 'full' | 'reduced';
  readonly 'timing.extended': boolean;
  readonly 'confirmation.level': 'standard' | 'teach-back';
}
export type NeedKey = keyof NeedValues;

export type NeedsMap = { readonly [K in NeedKey]?: Need<NeedValues[K]> };

export interface NeedsProfile {
  readonly v: 1;
  readonly preset?: PresetId;
  readonly needs: NeedsMap;
  /** Controls whether the preset family tag is sent to peers. Default true when absent. */
  readonly share?: boolean;
  readonly updated: IsoDate;
}
