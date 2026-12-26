// Action contracts for the demo taxi service: names, effect levels, input and output schemas.
// Source of truth: the brief for sites/taxi and docs/api-contracts.md §10C (taxi table, which names
// the actions differently: see the report). Price fields carry "x-ss-kind": "price" (invariant I8).
// PII is never an action argument: book_ride reads passengerName and passengerPhone only through slyData.
const date = { type: "string", format: "date" };
const time = { type: "string", minLength: 5, maxLength: 5, pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
const placeId = { type: "string", minLength: 1, maxLength: 20 };
const passengers = { type: "integer", minimum: 1, maximum: 4 };
const price = { type: "integer", minimum: 0, "x-ss-kind": "price" };
const quoteId = { type: "string", minLength: 3, maxLength: 20 };
const bookingId = { type: "string", minLength: 1, maxLength: 20 };
const text = { type: "string" };

const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const rideArgs = { pickup: placeId, dropoff: placeId, pickupDate: date, pickupTime: time, passengers, stepFree: { type: "boolean" } };
const rideFacts = {
  pickup: placeId, dropoff: placeId, pickupName: text, dropoffName: text, pickupDate: date, pickupTime: time, passengers, stepFree: { type: "boolean" },
  vehicle: text, distanceKm: { type: "integer", minimum: 1 },
};

export const contracts = {
  get_service_info: {
    effect: "read",
    inputSchema: object({}),
    outputSchema: object({
      today: date,
      bookableTo: date,
      currency: { type: "string", minLength: 3, maxLength: 3 },
      baseFare: price,
      perKm: price,
      maxPassengers: passengers,
      minNoticeMinutes: { type: "integer", minimum: 0 },
      stepFreeNotice: text,
      cancellationTerm: text,
      places: { type: "array", items: object({ id: placeId, name: text }) },
    }),
  },
  get_ride_quote: {
    effect: "read",
    inputSchema: object(rideArgs, ["pickup", "dropoff", "pickupDate", "pickupTime", "passengers"]),
    outputSchema: object({
      quoteId,
      ...rideFacts,
      baseFare: price,
      perKm: price,
      distanceFare: price,
      total: price,
      currency: { type: "string", minLength: 3, maxLength: 3 },
      cancellationTerm: text,
      stepFreeNotice: text,
      bookingPage: text, // a link to the quote page, filled in, for a visitor who is not on this site
    }, ["quoteId", ...Object.keys(rideFacts), "baseFare", "perKm", "distanceFare", "total", "currency", "cancellationTerm"]),
  },
  book_ride: {
    effect: "irreversible",
    inputSchema: object({ quoteId, ...rideArgs }, ["quoteId", "pickup", "dropoff", "pickupDate", "pickupTime", "passengers"]),
    outputSchema: object({
      bookingId: { type: "string", pattern: "^HT-\\d{4}$" },
      total: price,
      status: { type: "string", enum: ["confirmed"] },
    }),
    slyReads: ["passengerName", "passengerPhone"],
    slySchema: object({
      passengerName: { type: "string", minLength: 1, maxLength: 100 },
      passengerPhone: { type: "string", minLength: 7, maxLength: 20, pattern: "^\\+?[0-9][0-9 ()-]{5,18}[0-9]$" },
    }),
    // Fields the confirmation dialog shows, in order (D-39: every fee is shown, I8). Labels are copy keys.
    reviewDetails: ["pickup", "dropoff", "pickupAt", "passengers", "vehicle", "baseFare", "perKm", "distanceFare", "total", "cancellation"],
  },
  get_booking: {
    effect: "read", // the reconcile read: by quoteId after an unknown book_ride, by bookingId after an unknown cancel_booking
    inputSchema: object({ bookingId, quoteId }, []),
    outputSchema: object({
      found: { type: "boolean" },
      bookingId,
      status: { type: "string", enum: ["confirmed", "cancelled"] },
      ...rideFacts,
      total: price,
      cancellationTerm: text,
      canCancel: { type: "boolean" },
      freeCancelUntil: text, // local date and time, "YYYY-MM-DDTHH:MM"
    }, ["found"]),
  },
  cancel_booking: {
    effect: "irreversible", // D-120: a cancelled booking cannot be restored (the ride can be booked again, as a new booking)
    inputSchema: object({ bookingId }),
    outputSchema: object({ bookingId, status: { type: "string", enum: ["cancelled"] } }),
    reviewDetails: ["bookingId", "pickup", "dropoff", "pickupAt", "cancellation"],
  },
};
