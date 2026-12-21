// The `ShapeShift.tee` wrapper (api-contracts §9): site code passes the `actions` object its
// `registerActions(actions)` receives through here, and every registered action's `execute`
// result is copied into the DataStore before it goes back to the runtime unchanged.
// No runtime import (R1): this only wraps the functions it is given.
import type { JsonValue } from '../types';
import type { DataStore } from './store';

// VERIFY IN RUNTIME: `registerActions(actions)` receives `{ register(definition) }` and the definition's
// `execute(args, ctx)` result is the action output (action-transport.js loadActionModule, actions.js register).
interface ActionDefinition {
  readonly name: string;
  readonly execute: (args: never, ctx: never) => unknown;
}
interface Registrar {
  register(definition: never): unknown;
}

/** `sly_data` is private (the runtime strips it before the model sees it) and is never copied. */
function visible(result: unknown): JsonValue | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return result as JsonValue;
  const copy = { ...(result as Record<string, JsonValue>) };
  delete copy['sly_data'];
  return copy;
}

export function teeActions<T extends Registrar>(actions: T, store: DataStore): T {
  return {
    ...actions,
    register: (definition: ActionDefinition): unknown =>
      actions.register({
        ...definition,
        execute: async (args: never, ctx: never): Promise<unknown> => {
          const result = await definition.execute(args, ctx);
          const out = visible(result);
          if (out !== undefined) store.put(definition.name, out);
          return result;
        },
      } as never),
  };
}
