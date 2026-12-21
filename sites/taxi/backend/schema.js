// Tiny JSON-Schema subset checker, enough for the hotel action contracts:
// type (incl. arrays of types), required, properties, additionalProperties:false, items,
// minimum, maximum, minLength, maxLength, pattern, enum, format:"date".
// Returns a list of problems. Each problem names a path and a rule, never a value.
import { isIsoDate } from "./dates.js";

const typeOk = (type, v) =>
  ({
    object: v !== null && typeof v === "object" && !Array.isArray(v),
    array: Array.isArray(v),
    string: typeof v === "string",
    integer: Number.isInteger(v),
    number: typeof v === "number" && Number.isFinite(v),
    boolean: typeof v === "boolean",
    null: v === null,
  })[type] === true;

export function check(schema, value, path = "$") {
  const problems = [];
  const types = [].concat(schema.type ?? []);
  if (types.length && !types.some((t) => typeOk(t, value))) {
    return [{ path, rule: `type:${types.join("|")}` }];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push({ path, rule: "enum" });
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push({ path, rule: "minimum" });
    if (schema.maximum !== undefined && value > schema.maximum) problems.push({ path, rule: "maximum" });
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push({ path, rule: "minLength" });
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push({ path, rule: "maxLength" });
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push({ path, rule: "pattern" });
    if (schema.format === "date" && !isIsoDate(value)) problems.push({ path, rule: "format:date" });
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => problems.push(...check(schema.items, item, `${path}[${i}]`)));
  }
  if (typeOk("object", value)) {
    for (const key of schema.required ?? []) {
      if (!(key in value)) problems.push({ path: `${path}.${key}`, rule: "required" });
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in value) problems.push(...check(sub, value[key], `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in (schema.properties ?? {}))) problems.push({ path: `${path}.${key}`, rule: "additionalProperties" });
      }
    }
  }
  return problems;
}
