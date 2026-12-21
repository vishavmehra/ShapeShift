// Shared primitives for every SHAPESHIFT contract. Types only: no runtime code.

declare const brand: unique symbol;

/** Nominal typing. A `Brand<string, 'X'>` is a string that cannot be confused with another brand. */
export type Brand<T, N extends string> = T & { readonly [brand]: N };

export type JsonPrimitive = string | number | boolean | null;

/**
 * Plain JSON. Interfaces (for example `PiiValue`) are deliberately NOT assignable to this type,
 * so a personal value can never be put into an event payload by accident.
 */
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** `YYYY-MM-DD`. */
export type IsoDate = `${number}-${number}-${number}`;

/** `YYYY-MM-DDTHH:mm:ssZ` (UTC). */
export type IsoTimestamp = `${IsoDate}T${string}`;

/** Standard base64. */
export type Base64 = Brand<string, 'Base64'>;

/** RFC 4122 UUID. */
export type Uuid = Brand<string, 'Uuid'>;

/** Action name as registered by the site, for example `book_room`. */
export type ActionName = string;

/** FlowGraph step id, unique within a FlowGraph. */
export type StepId = string;
