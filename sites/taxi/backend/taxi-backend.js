// Demo backend for Harbour Taxis: pure functions over the demo data plus an injected store.
// No runtime imports. runtime-actions.js wraps these actions for the runtime.
// Effect levels: read (get_service_info, get_ride_quote, get_booking), write (cancel_booking),
// irreversible (book_ride).
// PII (passengerName, passengerPhone) arrives only as the second argument of book_ride, is validated,
// and is dropped. It is never stored, returned or put in an error.
// A fare is base fare plus whole kilometres times the rate (content.md §7). Nothing here is random.
import { contracts } from "./contracts.js";
import { check } from "./schema.js";
import { addDays, localNow, minutesOf, plusMinutes } from "./dates.js";
import { makeCopy } from "../js/copy.js";

export class TaxiError extends Error {
  /** @param {string} code  @param {string} field names the argument, never its value */
  constructor(code, field = "", rule = "") {
    super([code, field, rule].filter(Boolean).join(":"));
    this.name = "TaxiError";
    this.code = code;
    this.field = field;
    this.rule = rule;
  }
}

const freshState = () => ({ bookings: {}, byQuote: {}, counters: { booking: 0 } });

/** A short stable tag of a string (FNV-1a, 32 bits). It binds a quote to its ride and fare; it is not a secret. */
const tag = (text) => {
  let h = 0x811c9dc5;
  for (const char of text) h = Math.imul(h ^ char.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(16).toUpperCase().padStart(8, "0");
};

export function createTaxiBackend({ taxi, glossary, copy, store, clock = () => new Date() }) {
  const { t } = makeCopy(copy);
  const nameOf = (id) => glossary.names[id].en;
  const termOf = (id) => glossary.locked[id].en;
  const noticeMinutes = (stepFree) => (stepFree ? taxi.stepFreeNoticeHours * 60 : taxi.minNoticeMinutes);
  const now = () => localNow(taxi.timeZone, clock());

  /** Validate arguments against the action's input schema; name the first bad field. */
  const parse = (action, value) => {
    const [problem] = check(contracts[action].inputSchema, value ?? {});
    if (problem) {
      const field = problem.path.replace(/^\$\.?/, "").split(/[.[]/)[0] ?? "";
      throw new TaxiError("VALIDATION", field, problem.rule);
    }
    return value;
  };

  const distanceBetween = (a, b) => taxi.distanceKm[[a, b].sort().join("|")];
  const bookableTo = () => addDays(now().date, taxi.bookableToDays);
  /** The first pickup that can be booked today for this kind of vehicle: { date, time }. */
  const earliestPickup = (stepFree) => {
    const at = now();
    return plusMinutes(at.date, at.time, noticeMinutes(stepFree));
  };

  /** The checks every ride goes through, quote or booking. Returns the ride with stepFree filled in. Changes nothing. */
  const checkRide = (args) => {
    const { pickup, dropoff, pickupDate, pickupTime, passengers } = args;
    const stepFree = args.stepFree === true;
    for (const field of ["pickup", "dropoff"]) if (!taxi.places.includes(args[field])) throw new TaxiError("PLACE_UNKNOWN", field);
    if (pickup === dropoff) throw new TaxiError("SAME_PLACE", "dropoff");
    if (pickupDate < now().date || pickupDate > bookableTo()) throw new TaxiError("DATE_RANGE", "pickupDate");
    const at = now();
    if (minutesOf(pickupDate, pickupTime) < minutesOf(at.date, at.time) + noticeMinutes(stepFree)) {
      throw new TaxiError(stepFree ? "TOO_SOON_STEP_FREE" : "TOO_SOON", "pickupTime");
    }
    return { pickup, dropoff, pickupDate, pickupTime, passengers, stepFree };
  };

  const fareOf = (ride) => {
    const distanceKm = distanceBetween(ride.pickup, ride.dropoff);
    const distanceFare = distanceKm * taxi.perKm;
    return { distanceKm, baseFare: taxi.baseFare, perKm: taxi.perKm, distanceFare, total: taxi.baseFare + distanceFare };
  };
  const quoteIdOf = (ride, total) =>
    `Q-${tag([ride.pickup, ride.dropoff, ride.pickupDate, ride.pickupTime, ride.passengers, ride.stepFree ? 1 : 0, total].join("|"))}`;

  /** Everything the visitor is told about a ride and its fare. */
  const quote = (ride) => {
    const fare = fareOf(ride);
    return {
      quoteId: quoteIdOf(ride, fare.total),
      pickup: ride.pickup,
      dropoff: ride.dropoff,
      pickupName: nameOf(ride.pickup),
      dropoffName: nameOf(ride.dropoff),
      pickupDate: ride.pickupDate,
      pickupTime: ride.pickupTime,
      passengers: ride.passengers,
      stepFree: ride.stepFree,
      vehicle: t(ride.stepFree ? "vehicle.stepFree" : "vehicle.standard"),
      ...fare,
      currency: taxi.currency,
      cancellationTerm: termOf("T.freeCancel1h"),
      ...(ride.stepFree ? { stepFreeNotice: termOf("T.wavAdvance") } : {}),
    };
  };

  // ponytail: ids wrap after 9000 bookings; fine for a demo, widen the pattern if it ever matters.
  const nextBookingId = (state) => {
    const n = 1000 + ((taxi.bookingSeqStart - 1000 + state.counters.booking) % 9000);
    state.counters.booking += 1;
    return `${taxi.bookingPrefix}${n}`;
  };
  const withState = (fn) => {
    const state = store.load() ?? freshState();
    const result = fn(state);
    store.save(state);
    return result;
  };

  /** The checks book_ride makes. The quote id must match this ride at this fare, and be unused. Changes nothing. */
  const checkBook = (state, args) => {
    parse("book_ride", args);
    const ride = checkRide(args);
    if (args.quoteId !== quote(ride).quoteId) throw new TaxiError("QUOTE_CHANGED", "quoteId");
    if (state.byQuote[args.quoteId]) throw new TaxiError("QUOTE_USED", "quoteId");
    return ride;
  };
  const pickupMinutes = (booking) => minutesOf(booking.pickupDate, booking.pickupTime);
  const cancelDeadline = (booking) => pickupMinutes(booking) - taxi.cancelNoticeHours * 60;
  const canCancel = (booking) => booking.status === "confirmed" && minutesOf(now().date, now().time) <= cancelDeadline(booking);
  const requireBooking = (state, bookingId) => {
    const booking = state.bookings[bookingId];
    if (!booking) throw new TaxiError("BOOKING_UNKNOWN", "bookingId");
    return booking;
  };
  const rideOf = (booking) => {
    const { pickup, dropoff, pickupDate, pickupTime, passengers, stepFree } = booking;
    return { pickup, dropoff, pickupDate, pickupTime, passengers, stepFree };
  };

  /** What an action would do, for the confirmation dialog. Throws the same TaxiError the action would; changes nothing. */
  const preview = (action, args) => {
    const state = store.load() ?? freshState();
    if (action === "book_ride") {
      const ride = checkBook(state, args);
      return { ride, ...quote(ride) };
    }
    const { bookingId } = parse("cancel_booking", args);
    const booking = requireBooking(state, bookingId);
    if (booking.status === "cancelled") throw new TaxiError("ALREADY_CANCELLED", "bookingId");
    if (!canCancel(booking)) throw new TaxiError("CANCEL_TOO_LATE", "bookingId");
    return { bookingId, ...quote(rideOf(booking)) };
  };

  const actions = {
    get_service_info(args) {
      parse("get_service_info", args);
      return {
        today: now().date,
        bookableTo: bookableTo(),
        currency: taxi.currency,
        baseFare: taxi.baseFare,
        perKm: taxi.perKm,
        maxPassengers: taxi.maxPassengers,
        minNoticeMinutes: taxi.minNoticeMinutes,
        stepFreeNotice: termOf("T.wavAdvance"),
        cancellationTerm: termOf("T.freeCancel1h"),
        places: taxi.places.map((id) => ({ id, name: nameOf(id) })),
      };
    },

    /** Prices and the rules for the pickup time. It changes nothing and holds nothing. */
    get_ride_quote(args) {
      return quote(checkRide(parse("get_ride_quote", args)));
    },

    book_ride(args, slyData) {
      parse("book_ride", args);
      const [problem] = check(contracts.book_ride.slySchema, slyData ?? {});
      if (problem) throw new TaxiError("DETAILS_INVALID", problem.path.replace(/^\$\.?/, ""), problem.rule);
      return withState((state) => {
        const ride = checkBook(state, args);
        const { total } = fareOf(ride);
        const bookingId = nextBookingId(state);
        state.byQuote[args.quoteId] = bookingId;
        state.bookings[bookingId] = { quoteId: args.quoteId, ...ride, total, status: "confirmed" };
        return { bookingId, total, status: "confirmed" };
      });
    },

    /** The reconcile read of book_ride: ask by quoteId after an unknown outcome, by bookingId for the status page. */
    get_booking(args) {
      parse("get_booking", args);
      if ((args.bookingId === undefined) === (args.quoteId === undefined)) throw new TaxiError("VALIDATION", "bookingId", "one-of");
      const state = store.load() ?? freshState();
      const bookingId = args.bookingId ?? state.byQuote[args.quoteId];
      const booking = bookingId === undefined ? undefined : state.bookings[bookingId];
      if (!booking) return { found: false };
      const { pickupName, dropoffName, vehicle, distanceKm, cancellationTerm } = quote(rideOf(booking));
      const until = plusMinutes(booking.pickupDate, booking.pickupTime, -taxi.cancelNoticeHours * 60);
      return {
        found: true,
        bookingId,
        status: booking.status,
        pickup: booking.pickup,
        dropoff: booking.dropoff,
        pickupName,
        dropoffName,
        pickupDate: booking.pickupDate,
        pickupTime: booking.pickupTime,
        passengers: booking.passengers,
        stepFree: booking.stepFree,
        vehicle,
        distanceKm,
        total: booking.total,
        cancellationTerm,
        canCancel: canCancel(booking),
        freeCancelUntil: `${until.date}T${until.time}`,
      };
    },

    cancel_booking(args) {
      preview("cancel_booking", args);
      return withState((state) => {
        const booking = state.bookings[args.bookingId];
        booking.status = "cancelled";
        delete state.byQuote[booking.quoteId]; // the same ride can be booked again
        return { bookingId: args.bookingId, status: "cancelled" };
      });
    },
  };

  return {
    actions,
    contracts,
    helpers: { quote, preview, earliestPickup, bookableTo, nameOf, termOf, noticeMinutes, places: taxi.places, fare: (pickup, dropoff) => fareOf({ pickup, dropoff }) },
  };
}
