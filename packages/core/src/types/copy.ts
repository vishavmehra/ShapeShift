// Copy keys, safe vs model text, copy tables and glossary (api-contracts §7; content.md §3, §10A).
// Invariant I4: model text reaches the DOM only through a copy key plus the placeholder fidelity
// check. `ModelText` is opaque and cannot be assigned to `SafeText` (or to `string`); only
// `text/resolve` returns `SafeText`.
import type { ActionName, Brand, IsoDate } from './primitives';

declare const modelTextBox: unique symbol;

/** Key into a copy table; matches `^[a-z][a-zA-Z0-9_.]+$`, e.g. `step.room.title`. */
export type CopyKey = Brand<string, 'CopyKey'>;

/** Text that passed resolution (copy key + token check). The only type a component may render. */
export type SafeText = Brand<string, 'SafeText'>;

/**
 * Text a model produced. Opaque on purpose: an interface, not a string, so it also cannot reach
 * `textContent` or a template literal by accident. The only unwrap lives in `text/`.
 */
export interface ModelText {
  readonly [modelTextBox]: string;
}

/** `N` number or money, `D` date or time, `P` proper name, `T` locked glossary term. */
export type PlaceholderKind = 'N' | 'D' | 'P' | 'T';
/** For example `N1`. */
export type PlaceholderId = `${PlaceholderKind}${number}`;
/** For example `⟦N1⟧`. */
export type PlaceholderToken = `⟦${PlaceholderId}⟧`;

export interface CopyEntry {
  /** Source string with placeholder tokens. Not renderable until resolved. */
  readonly text: string;
  /** For `action.*` keys: the one action this label may be used with (invariant I7). */
  readonly boundTo?: ActionName;
  /** Names of the values that fill the tokens, in token order. Length equals token count. */
  readonly params?: readonly string[];
  /**
   * Money and commitment copy: `resolveCopy` ignores any model wording for this key (D-78), because
   * a swap of two same-kind tokens (`⟦N1⟧` and `⟦N2⟧`) passes the token check but changes meaning.
   */
  readonly noModel?: boolean;
  /**
   * The language of this entry when it is not the table's own: set only by `text/fallback.ts` on an English entry
   * that stands in for a missing key of another language, so the renderer can mark the part (WCAG 3.1.2). Never
   * written in a copy file, and a table built from a file never has it.
   */
  readonly lang?: string;
}

export interface CopyTableMeta {
  /** For example `en-IN`. */
  readonly locale: string;
  readonly version: 1;
  readonly reviewedBy?: string;
  readonly reviewedOn?: IsoDate;
}

/** A copy table file exactly as stored: `meta` sits beside the keys. */
export interface CopyTableFile {
  readonly meta: CopyTableMeta;
  readonly [key: string]: CopyEntry | CopyTableMeta;
}

/** A copy table after loading: `meta` split from the keyed entries. */
export interface CopyTable {
  readonly meta: CopyTableMeta;
  readonly entries: ReadonlyMap<CopyKey, CopyEntry>;
}

/** Glossary languages shipped in P0. */
export type GlossaryLang = 'en' | 'hi';
export type GlossaryStrings = Readonly<Record<GlossaryLang, string>>;
/** For example `T.nonRefundable`. */
export type TermId = `T.${string}`;

/** `sites/<site>/glossary.json`. Locked terms render only from here (invariant I4). */
export interface Glossary {
  /** Contract version (CLAUDE.md section 4.6, D-162): glossary.schema.json requires exactly 1. */
  readonly version: 1;
  /** Brand and room names that stay as written. */
  readonly names: Readonly<Record<string, GlossaryStrings>>;
  readonly locked: Readonly<Record<TermId, GlossaryStrings>>;
}
