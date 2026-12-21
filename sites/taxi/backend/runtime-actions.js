// The taxi service's actions as the runtime registers them (skill templates/site-actions.js shape).
// Business rules stay in createTaxiBackend. This file only
//  - describes each action to the model (descriptions are for the model, never shown to a visitor),
//  - turns a TaxiError into the skill's refusal shape {ok:false, reason, field, code},
//  - asks the visitor before a write runs on the model-tool path (decisions D-34).
// Effect levels come from the contracts: book_ride and cancel_booking are irreversible (D-120), and book_ride reads
// the passenger's name and phone only from slyData.
import { TaxiError } from "./taxi-backend.js";

const MODEL_SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "enum",
  "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "format", "description",
]);

/**
 * The runtime's schema subset (runtime/actions.js checkSchema) has no `pattern` and no type arrays.
 * Keep the contract's wording, and drop what the subset cannot express.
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
  return { ...rest, properties: { ok: { type: "boolean" }, reason: { type: "string" }, field: { type: "string" }, code: { type: "string" }, ...rest.properties } };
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
 * Approvals the visitor gave in a dialog, each good for one write or irreversible call from this page's
 * origin. An approval binds the origin, the action and every argument (decisions D-76).
 * @param origin  this page's origin; an item from any other origin is not noted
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
        if (item.effect !== "write" && item.effect !== "irreversible") continue;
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

/** The skill's refusal shape for a TaxiError: {ok:false, reason, field?, code}. The reason is for the model to relay. */
export function refusalFor(site, error) {
  const { t, fmt, backend } = site;
  const { earliestPickup, bookableTo, noticeMinutes } = backend.helpers;
  const soon = (stepFree) => {
    const at = earliestPickup(stepFree);
    return { D1: fmt.date(at.date), D2: at.date, D3: at.time };
  };
  const reasons = {
    VALIDATION: () => t("reason.VALIDATION", { P1: error.field || "the request" }),
    DATE_RANGE: () => t("reason.DATE_RANGE", { D1: fmt.date(bookableTo()), D2: bookableTo() }),
    TOO_SOON: () => t("reason.TOO_SOON", { N1: noticeMinutes(false), ...soon(false) }),
    TOO_SOON_STEP_FREE: () => t("reason.TOO_SOON_STEP_FREE", { N1: noticeMinutes(true) / 60, ...soon(true) }),
  };
  const reason = (reasons[error.code] ?? (() => t(`reason.${error.code}`)))();
  return { ok: false, reason, ...(error.field ? { field: error.field } : {}), code: error.code };
}

const ARGS = {
  pickup: "Pickup place id, from the visitor's choice among the places the service lists.",
  dropoff: "Drop-off place id, from the visitor's choice among the places the service lists. It differs from the pickup.",
  pickupDate: "Pickup date as YYYY-MM-DD, from the visitor. Work out relative days from today's date in the service info.",
  pickupTime: "Pickup time as HH:MM on a 24-hour clock, in the service's local time, from the visitor.",
  passengers: "Number of passengers, 1 to 4.",
  stepFree: "true only when the visitor asks for a wheelchair-accessible vehicle. Leave it out otherwise.",
  quoteId: "The quoteId of the quote for exactly this ride.",
  bookingId: "Booking reference, for example HT-3150.",
};

/**
 * @param site  { taxi, t, fmt, backend } as js/site.js builds it
 * @param deps  { origin, ledger, askWrite(item) -> Promise<boolean>, pageBase }  pageBase is the site's root URL
 * @return runtime action definitions, ready for actions.register()
 */
export function buildActions(site, { origin, ledger, askWrite, pageBase }) {
  const { t, backend } = site;
  const { preview } = backend.helpers;
  const declined = () => ({ ok: false, reason: t("reason.DECLINED"), code: "DECLINED" });

  /** Run a backend action. Rules refuse by returning; anything else is unexpected and rethrown. */
  const run = (name, args, slyData) => {
    try {
      return withoutNulls(backend.actions[name](args, slyData));
    } catch (error) {
      if (error instanceof TaxiError) return refusalFor(site, error);
      throw error;
    }
  };

  /** A link to the quote page with the ride filled in, for a visitor who is on another site. */
  const bookingPage = (args) => {
    const link = new URL("quote.html", pageBase);
    for (const key of ["pickup", "dropoff", "pickupDate", "pickupTime", "passengers"]) link.searchParams.set(key, String(args[key]));
    if (args.stepFree === true) link.searchParams.set("stepFree", "1");
    return link.href;
  };
  const answer = (name, args, context) => {
    const out = run(name, args, context?.slyData);
    return name === "get_ride_quote" && out.code === undefined ? { ...out, bookingPage: bookingPage(args) } : out;
  };

  /**
   * A write or the booking. An approval from a dialog the visitor answered comes first; with none, the
   * site asks (decisions D-34): a model-tool write is not confirmed by the runtime, and the booking's
   * own confirmation is skipped when the page is not the top page (runner.js:549-552).
   */
  const ask = async (name, description, effect, args, context) => {
    // VERIFY IN RUNTIME: execute() gets { requestId, signal, slyData } and the signal aborts a cancelled call (actions.js:175, pinned 59efd72).
    if (context?.signal?.aborted) return declined();
    if (!ledger.take(name, args, origin)) {
      try {
        preview(name, args); // a refusal the visitor could do nothing about needs no dialog
      } catch (error) {
        if (error instanceof TaxiError) return refusalFor(site, error);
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
    for (const place of ["pickup", "dropoff"]) if (inputSchema.properties[place]) inputSchema.properties[place].enum = [...backend.helpers.places];
    const asksVisitor = contract.effect !== "read";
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

  const ride = ["pickup", "dropoff", "pickupDate", "pickupTime", "passengers", "stepFree"];
  return [
    define("get_service_info", "Read today's date in the service's time zone, the last day a ride can be booked, the rates, the places a ride can start or end at (with the ids the other tools take), the notice a wheelchair-accessible vehicle needs and the cancellation term. Call it before you pick or suggest a date or a place. Changes nothing.", []),
    define("get_ride_quote", "Read the fare for a ride between two places: base fare, distance fare, total and currency, the vehicle, the cancellation term and, for a wheelchair-accessible vehicle, the notice it needs. Use these figures; never add them up yourself. The result has a quoteId, which a booking needs, and a bookingPage link to finish on the site. Refuses a pickup that is too soon or out of range. Changes nothing and holds no ride.", ride),
    define("get_booking", "Read a booking by bookingId (for example HT-3150), or by the quoteId it was booked from. Use it after an unknown outcome of book_ride, with the quoteId, and never book again before you have; after an unknown outcome of cancel_booking, with the bookingId. Returns found, and the ride, total, status and whether it can still be cancelled for free when found. Pass exactly one of bookingId and quoteId. Changes nothing.", ["bookingId", "quoteId"]),
    define("book_ride", "Book a ride. Call it only when the visitor asks to book, with the quoteId and the same ride details as the quote you showed. The passenger's name and phone number are private: never ask for them in the chat and never put them in arguments. The browser shows the visitor the ride, the fare lines, the total and the cancellation term and asks them to confirm. If the result is unknown, call get_booking with the quoteId and never book again. Returns bookingId, total and status.", ["quoteId", ...ride], {
      slyData: { reads: backend.contracts.book_ride.slyReads },
    }),
    define("cancel_booking", "Cancel a booking. Call it only when the visitor asks to cancel. The browser asks the visitor first. It cannot be undone: the ride can only be booked again as a new booking. Refuses once less than an hour remains before pickup. If the result is unknown, call get_booking with the bookingId and never cancel again. Returns the bookingId and status cancelled.", ["bookingId"]),
  ];
}
