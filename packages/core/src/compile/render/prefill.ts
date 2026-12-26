// What a field shows when the visitor comes back to it (Back, a mode switch, a redraw): the answer
// the FlowStore already holds for it (D-150). The plan stays string-free, so the value comes through
// the render env, never the plan. A personal answer is a `{ $vault }` pointer in the store; it is
// opened here with the env's vault reader, at render time, for a text field only, and the value
// goes into the element and nowhere else (R6: not a plan, a span, a log or the DataStore).
// Nothing is changed on the way (no `visible()`, no formatting): it is the visitor's own text and
// goes back into an editable control exactly as it was typed.
import type { JsonValue, VaultRef } from "../../types";
import type { RenderEnv } from "./texts";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const INTEGER = /^-?\d+$/;

const isRef = (v: JsonValue | VaultRef): v is VaultRef =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  typeof (v as { readonly $vault?: unknown }).$vault === "string";

/** The scalar an answer is, as the text a control takes; `undefined` for anything a control cannot show. */
function scalar(v: JsonValue): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : undefined;
  return typeof v === "boolean" ? String(v) : undefined;
}

/** The `value` attribute for the field bound by a node of component `c`, or `undefined` to leave it empty. */
export function prefillOf(
  c: string,
  field: string | undefined,
  env: RenderEnv,
): string | undefined {
  if (
    field === undefined ||
    env.answers === undefined ||
    !Object.hasOwn(env.answers, field)
  )
    return undefined;
  const answer = env.answers[field];
  if (answer === undefined) return undefined;
  if (isRef(answer))
    return c === "ss-text" ? env.vault?.reveal(answer.$vault) : undefined;
  const text = scalar(answer);
  if (text === undefined) return undefined;
  switch (c) {
    case "ss-text":
    case "ss-choice-list":
      return text;
    case "ss-stepper":
      return INTEGER.test(text) ? text : undefined;
    case "ss-date":
      return ISO_DATE.test(text) ? text : undefined;
    default:
      return undefined;
  }
}
