// Vault and sly_data contracts. This is the ONLY place a personal value (name, email, phone,
// arrival time) may be typed. CLAUDE.md §11: PII reaches actions only as sly_data, never in a
// prompt, a FlowEvent, a ScreenPlan, a log or a span.
import type { Brand } from './primitives';

declare const piiBox: unique symbol;

/**
 * A personal value, boxed. Deliberately an interface wrapping a symbol key: it is not a string,
 * not `JsonValue`, and not renderable. Only the vault module unwraps it.
 */
export interface PiiValue {
  readonly [piiBox]: true;
}

/**
 * Key a personal value is stored under, e.g. `guestName`. Equals the FlowGraph field `name`
 * for a field with `vault: true`.
 *
 * Reserved: keys `http_headers` and `backend_token` flow to MCP/REST origins in the reference
 * runtime (seams.txt §3.15), so no vault key may use them.
 */
export type VaultKey = Brand<string, 'VaultKey'>;

/** What a FlowEvent may carry instead of a personal value: a pointer, never the value. */
export interface VaultRef {
  readonly $vault: VaultKey;
}

/**
 * What the renderer may ask of the vault (D-111): one personal value as text, to draw it in a review
 * line (SC 3.3.4). Read-only, called at render time only, and never for a plan, span or log.
 */
export interface VaultReader {
  /** The stored value, or `undefined` when the vault holds none under `key`. */
  reveal(key: string): string | undefined;
}

/** sly_data in SHAPESHIFT's hands (before the port unwraps it for the runtime). */
export type SlyData = Readonly<Record<string, PiiValue>>;

/** The visitor's vault contents for one session. Lives in memory and the vault store only. */
export type VaultContents = ReadonlyMap<VaultKey, PiiValue>;
