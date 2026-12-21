// Effect levels and the site-action contract (api-contracts §10C; runtime actions.js).
import type { ActionName, JsonValue } from './primitives';
import type { VaultKey } from './vault';

/** Effect level an action declares. `irreversible` must go through the runtime confirmation (R3). */
export const EFFECT_LEVELS = ['read', 'write', 'irreversible'] as const;
export type Effect = (typeof EFFECT_LEVELS)[number];

// Proven by tests/e2e/seams.spec.ts (a): the default is 'local-only' (seams.txt §3.3).
// VERIFY IN RUNTIME: 'bridge' and 'top-level' are read, not run.
export const ACTION_AVAILABILITIES = ['local-only', 'bridge', 'top-level'] as const;
export type ActionAvailability = (typeof ACTION_AVAILABILITIES)[number];

/**
 * A JSON Schema object as the runtime accepts it (bounded subset, objects set
 * `additionalProperties: false`). Output properties that carry money are marked
 * `"x-ss-kind": "price"` (invariant I8).
 */
export type ActionSchema = { readonly [key: string]: JsonValue };

/** Keys an action may read from, and write to, sly_data. */
export interface ActionSlyPolicy {
  /** Vault keys the runtime hands to this action. Only these reach `execute`. */
  readonly reads: readonly VaultKey[];
  /** Keys the action may return under `sly_data`; the runtime filters the result by this list. */
  readonly writes: readonly string[];
}

/** What SHAPESHIFT needs to know about one registered site action (infer, lint, compile). */
export interface ActionContract {
  readonly name: ActionName;
  readonly description: string;
  readonly effect: Effect;
  readonly availability?: ActionAvailability;
  readonly inputSchema: ActionSchema;
  readonly outputSchema?: ActionSchema;
  readonly slyData?: ActionSlyPolicy;
}
