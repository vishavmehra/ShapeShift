// Derived v1 (api-contracts §10B; technical-doc §3.2). Pure output of `derive(profile)`;
// never persisted, never sent.

/** The ~10 layout niches (config-and-thresholds §10I). */
export const CLASS_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'] as const;
export type ClassId = (typeof CLASS_IDS)[number];

/** The layout-changing part of a presentation. */
export interface StructClass {
  readonly chunking: 'one' | 'few' | 'all';
  readonly choice: 'cards' | 'list';
  readonly nav: 'linear' | 'free';
  readonly modality: 'visual' | 'conversational';
  readonly scan: boolean;
}

/** The CSS-only part of a presentation. */
export interface Tokens {
  readonly targetPx: number;
  readonly textScale: number;
  readonly contrast: 'normal' | 'high';
  readonly motion: 'full' | 'reduced';
  readonly spacing: number;
  /** BCP-47, for example `hi-IN`. */
  readonly locale: string;
  readonly dir: 'ltr' | 'rtl';
}

/** Measured motor ability and the chunk limit the solver must respect. */
export interface Ability {
  readonly fittsA: number;
  readonly fittsB: number;
  readonly errorRate: number;
  /** Most fields on one screen. `null` means no limit (lean): JSON has no Infinity (D-45). */
  readonly chunkLimit: number | null;
}

export interface Derived {
  readonly v: 1;
  readonly structural: StructClass;
  readonly classId: ClassId;
  readonly tokens: Tokens;
  readonly ability: Ability;
}
