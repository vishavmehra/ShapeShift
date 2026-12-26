// The hotel's actions as the runtime registers them (skill templates/site-actions.js shape).
// Business rules stay in createHotelBackend. This file only
//  - describes each action to the model (descriptions are for the model, never shown to a visitor),
//  - turns a HotelError into the skill's refusal shape {ok:false, reason, field, code},
//  - asks the visitor before a write runs on the model-tool path (decisions D-34), and
//  - keeps the booking pages' draft in step, so a hold made in chat continues on the details page.
// Effect levels come from the contracts (api-contracts 10C): hold/release/extend are write,
// book_room is irreversible and reads the guest's name and email only from slyData.
import { HotelError } from "./hotel-backend.js";
import { pageSync } from "../js/page-sync.js";

const MODEL_SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "enum",
  "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "format", "description",
]);

/**
 * The runtime's schema subset (runtime/actions.js checkSchema, validateData) has no `pattern` and no
 * type arrays. Keep the contract's wording, drop what the subset cannot express, and say "not stated"
 * by leaving the key out (see withoutNulls).
 */
export function runtimeSchema(schema) {
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!MODEL_SCHEMA_KEYS.has(key) && !key.startsWith("x-")) continue;
    if (key === "type" && Array.isArray(value)) out.type = value.find((type) => type !== "null");
    else if (key === "properties") out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, runtimeSchema(v)]));
    else if (key === "items") out.items = runtimeSchema(value);
    else out[key] = value;
  }
  return out;
}

/** A refusal is a normal result, so the output schema also accepts {ok, reason, field, code}. */
const refusable = (schema) => {
  const { required, ...rest } = runtimeSchema(schema);
  return {
    ...rest,
    properties: {
      ok: { type: "boolean" },
      reason: { type: "string" },
      field: { type: "string" },
      code: { type: "string" },
      ...rest.properties,
    },
  };
};

const withoutNulls = (value) => JSON.parse(JSON.stringify(value, (_, v) => (v === null ? undefined : v)));

/**
 * How long an approval waits for its call. A tap or a form runs the action straight after its dialog, so
 * a few seconds are enough; a longer wait only gives an unrelated identical call a chance to use it (S3-7).
 */
export const APPROVAL_TTL_MS = 10_000;

/** JSON with the keys of every object in sorted order, so equal arguments make equal keys. */
const canon = (value) => JSON.stringify(value, (_, v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v);

/**
 * Approvals the visitor gave in a dialog (the form-submit and review paths), each good for one write or
 * irreversible call from this page's origin. An approval binds the origin, the action and every argument.
 * @param origin  this page's origin; an item from any other origin is not noted (decisions D-76)
 */
export function approvalLedger({ origin, ttlMs = APPROVAL_TTL_MS, now = Date.now } = {}) {
  let entries = [];
  const key = (at, action, args) => `${at} ${action} ${canon(args)}`;
  const live = (at) => entries.filter((e) => at - e.at < ttlMs);
  return {
    note(items) {
      const at = now();
      entries = live(at);
      for (const item of items) {
        if (item.effect === "read" || (item.effect !== "write" && item.effect !== "irreversible")) continue;
        if (typeof origin !== "string" || item.origin !== origin) continue;
        entries.push({ key: key(origin, item.action, item.arguments), at });
      }
    },
    take(action, args, at = origin) {
      const now_ = now();
      const index = entries.findIndex((e) => e.key === key(at, action, args) && now_ - e.at < ttlMs);
      if (index < 0) return false;
      entries.splice(index, 1);
      return true;
    },
    /** Forget every approval nobody used: after a decline, an error, a cancel, a finished call or a hand-back. */
    clear() {
      entries = [];
    },
  };
}

/** The skill's refusal shape for a HotelError: {ok:false, reason, field?, code}. The reason is for the model to relay. */
export function refusalFor(site, error, args = {}) {
  const { t, fmt, rooms, backend } = site;
  const { from, to } = backend.helpers.bookableWindow();
  const reasons = {
    VALIDATION: () => t("reason.VALIDATION", { P1: error.field || "the request" }),
    DATE_RANGE: () => t("reason.DATE_RANGE", { D1: fmt.date(from), D2: from, D3: fmt.date(to), D4: to }),
    DATE_FULL: () => {
      const near = backend.helpers.nearestFreeDates(args);
      return near.length ? t("reason.DATE_FULL", { P1: near.join(" and ") }) : t("reason.DATE_FULL.none");
    },
    GUESTS_EXCEEDED: () => t("reason.GUESTS_EXCEEDED", { N1: rooms.find((r) => r.id === args.room)?.maxGuests ?? 0 }),
  };
  const reason = (reasons[error.code] ?? (() => t(`reason.${error.code}`)))();
  return { ok: false, reason, ...(error.field ? { field: error.field } : {}), code: error.code };
}

const ARGS = {
  room: "Room id from search_rooms or get_room_details.",
  checkIn: "Check-in date as YYYY-MM-DD, from the visitor.",
  nights: "Number of nights, 1 to 14.",
  guests: "Number of guests, 1 to 6.",
  holdId: "Hold reference from hold_room, for example H-1001.",
};

/**
 * @param site  { hotel, rooms, t, fmt, backend, draft, receipt } as js/site.js builds it
 * @param deps  { origin, ledger, askWrite(item) -> Promise<boolean> }
 * @return runtime action definitions, ready for actions.register()
 */
export function buildActions(site, { origin, ledger, askWrite }) {
  const { hotel, rooms, t, backend } = site;
  const { preview } = backend.helpers;

  const declined = () => ({ ok: false, reason: t("reason.DECLINED"), code: "DECLINED" });

  /** Run a backend action. Rules refuse by returning; anything else is unexpected and rethrown. */
  const run = (name, args, slyData) => {
    try {
      return withoutNulls(backend.actions[name](args, slyData));
    } catch (error) {
      if (error instanceof HotelError) return refusalFor(site, error, args);
      throw error;
    }
  };

  // Page state follows a successful action, as it does when the page's own buttons make it.
  const sync = pageSync(site);
  const pages = {
    hold_room: sync.afterHold,
    release_hold: (args) => sync.afterRelease(args.holdId),
    extend_hold: (args, out) => sync.afterExtend(args.holdId, out),
    book_room: sync.afterBook,
  };

  /** The action itself: the backend runs it, and the page follows. */
  const answer = (name, args, context) => {
    const out = run(name, args, context?.slyData);
    if (out.code === undefined) pages[name]?.(args, out); // a refusal carries a code
    return out;
  };

  /**
   * A write or the booking. An approval from a dialog the visitor answered comes first; with none, the
   * site asks (decisions D-34): a model-tool write is not confirmed by the runtime, and the booking's
   * own confirmation is skipped when the page is not the top page (runner.js:549-552), so this is the
   * second safeguard (S3-5).
   */
  const ask = async (name, description, effect, args, context) => {
    // VERIFY IN RUNTIME: execute() gets { requestId, signal, slyData } and the signal aborts a cancelled call (actions.js:175, pinned 59efd72).
    if (context?.signal?.aborted) return declined(); // the visitor cancelled: no approval counts any more
    if (!ledger.take(name, args, origin)) {
      try {
        preview(name, args); // a refusal the visitor could do nothing about needs no dialog
      } catch (error) {
        if (error instanceof HotelError) return refusalFor(site, error, args);
        throw error;
      }
      if (!(await askWrite({ action: name, description, origin, effect, arguments: args }))) return declined();
    }
    return answer(name, args, context);
  };

  const define = (name, description, argNames, extra = {}) => {
    const contract = backend.contracts[name];
    const inputSchema = runtimeSchema(contract.inputSchema);
    for (const arg of argNames) inputSchema.properties[arg].description = ARGS[arg];
    if (inputSchema.properties.room) inputSchema.properties.room.enum = rooms.map((r) => r.id);
    const asksVisitor = contract.effect !== "read"; // writes and the irreversible booking (S3-5)
    return {
      name,
      description,
      effect: contract.effect,
      inputSchema,
      outputSchema: refusable(contract.outputSchema),
      ...extra,
      async execute(args, context) {
        if (!asksVisitor) return answer(name, args, context);
        try {
          return await ask(name, description, contract.effect, args, context);
        } finally {
          ledger.clear(); // an approval nobody used must not wait for the next identical call (S3-7, D-76)
        }
      },
    };
  };

  const hold = `${hotel.holdMinutes} minutes`;
  return [
    define("search_rooms", `Find the rooms that are free and fit the guests for a stay, with each room's price per night in rupees. Call it before suggesting a room. count 0 means those nights are full. Changes nothing.`, ["checkIn", "nights", "guests"]),
    define("get_room_details", `Read one room: floor, step-free access and roll-in shower (a missing stepFree or shower means the hotel does not state it, so say it is not stated), breakfast, cancellation term, cleaning fee and accessibility features. Call it before answering about a room. Changes nothing.`, ["room"]),
    define("get_policies", `Read check-in and check-out times, whether taxes are included in the prices, today's date in hotel time and the first and last check-in dates that can be booked (YYYY-MM-DD). Call it before you pick or suggest a date. Changes nothing.`, []),
    define("quote_stay", `Read what a stay costs in rupees: the room cost for the nights, the cleaning fee and the total, with the currency. Use these figures; never add them up yourself. It does not check that the room is free. Changes nothing.`, ["room", "checkIn", "nights", "guests"]),
    define("hold_room", `Hold a room for ${hold} for a stay. Nothing is charged. Call it only when the visitor asks to hold a room that search_rooms showed as free. The browser asks the visitor first. Returns holdId and expiresAt.`, ["room", "checkIn", "nights", "guests"]),
    define("release_hold", `Release a hold, so the room goes back to the free rooms. Call it only when the visitor asks. The browser asks the visitor first. Returns ok, false when no active hold has that reference.`, ["holdId"]),
    define("extend_hold", `Hold the room for ${hold} more from now, before the hold ends. Call it only when the visitor asks. The browser asks the visitor first. Returns the new expiresAt.`, ["holdId"]),
    define("book_room", `Book a held room. Call it only when the visitor asks to book, with the holdId, room, checkIn, nights and guests of that hold. The guest's name and email are private: never ask for them in the chat and never put them in arguments. The browser shows the visitor the room cost, cleaning fee, total and cancellation term and asks them to confirm. If the result is unknown, call find_booking with the holdId and never book again. Returns bookingId, total and status.`, ["holdId", "room", "checkIn", "nights", "guests"], {
      slyData: { reads: backend.contracts.book_room.slyReads },
    }),
    define("find_booking", `Check whether a hold was booked, by holdId. Use it after an unknown outcome. Returns found, and when found the bookingId, total and status of the stored booking. Changes nothing.`, ["holdId"]),
  ];
}
