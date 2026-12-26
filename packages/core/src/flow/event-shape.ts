// Structural checks for events and values entering the reducer. Pure and total: they never throw,
// whatever the input (a replayed sessionStorage log may have been tampered with). PR-01, PR-03.
import { PRESET_IDS } from '../types';
import type { FlowEvent, InputModality, JsonValue, VaultRef } from '../types';

const MODALITIES: readonly InputModality[] = ['touch', 'keyboard', 'voice', 'head', 'switch'];
const RECEIPT_STATUSES: readonly string[] = ['succeeded', 'unknown', 'not_started', 'cancelled', 'error'];
const OUTCOMES: readonly string[] = ['succeeded', 'not_found', 'unknown'];
const MAX_DEPTH = 6;
const MAX_RECEIPTS = 16;

// PII-like: an email, a "+" international number, a run of 10+ digits, or a grouped phone number.
// ISO dates (2027-03-14) and booking ids (SB-4821) do not match.
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /\+\d{6,}|\d{10,}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** True when `v` is plain JSON of bounded depth (no undefined, NaN, functions, class instances). */
export function isJson(v: unknown, depth = 0): v is JsonValue {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (depth >= MAX_DEPTH) return false;
  if (Array.isArray(v)) return v.length <= 64 && v.every((x) => isJson(x, depth + 1));
  if (!isObj(v) || Object.getPrototypeOf(v) !== Object.prototype) return false;
  const keys = Object.keys(v);
  return keys.length <= 32 && keys.every((k) => isJson(v[k], depth + 1));
}

/** True when any string inside `v` looks like an email or a phone number. Deep values count as PII-like. */
export function piiLike(v: unknown, depth = 0): boolean {
  if (typeof v === 'string') return EMAIL.test(v) || PHONE.test(v);
  if (v === null || typeof v !== 'object') return false;
  if (depth >= MAX_DEPTH) return true;
  const items = Array.isArray(v) ? v : Object.entries(v).flat();
  return items.some((x) => piiLike(x, depth + 1));
}

export const isVaultRef = (v: unknown): v is VaultRef =>
  isObj(v) && Object.keys(v).length === 1 && typeof v['$vault'] === 'string';

function wellFormedBody(e: Record<string, unknown>): boolean {
  switch (e['type']) {
    case 'StepEntered':
      return isStr(e['stepId']) && isNum(e['at']);
    case 'FieldAnswered':
      return isStr(e['field']) && MODALITIES.includes(e['via'] as InputModality) && (isVaultRef(e['value']) || isJson(e['value']));
    case 'ActionRequested':
      return isStr(e['action']) && isStr(e['idemKey']);
    case 'ReceiptReceived': {
      const r = e['receipts'];
      return (
        isStr(e['flowEventId']) &&
        Array.isArray(r) &&
        r.length > 0 &&
        r.length <= MAX_RECEIPTS &&
        r.every(
          (x) =>
            isObj(x) &&
            isStr(x['action']) &&
            isStr(x['receiptId']) &&
            RECEIPT_STATUSES.includes(x['status'] as string) &&
            (x['summary'] === undefined || (isObj(x['summary']) && isJson(x['summary']) && Object.values(x['summary']).every((s) => s === null || typeof s !== 'object'))),
        )
      );
    }
    case 'AlternativeChosen':
      return isStr(e['field']) && MODALITIES.includes(e['via'] as InputModality) && (typeof e['value'] === 'string' || typeof e['value'] === 'boolean' || isNum(e['value']));
    case 'ConciergeProposed':
      return isStr(e['stepId']) && isNat(e['gen']);
    case 'ModeChanged':
      return PRESET_IDS.includes(e['preset'] as (typeof PRESET_IDS)[number]);
    case 'TurnAbandoned':
      return isNat(e['gen']) && (e['reason'] === 'timeout' || e['reason'] === 'user');
    case 'ReconcileResult':
      return isStr(e['action']) && OUTCOMES.includes(e['outcome'] as string);
    default:
      return false;
  }
}

/** Narrowing guard: `unknown` is a FlowEvent with every field of the right type. */
export const wellFormed = (e: unknown): e is FlowEvent => isObj(e) && isStr(e['id']) && isNum(e['t']) && e['t'] >= 0 && wellFormedBody(e);
