// Action contracts for the demo hotel: names, effect levels, input and output schemas.
// Source of truth: docs/api-contracts.md §10C (hotel table) and constraints.md §18.1.
// Price fields carry "x-ss-kind": "price" (invariant I8). PII is never an action argument:
// book_room reads guestName and guestEmail only through slyData.
const date = { type: "string", format: "date" };
const roomId = { type: "string", minLength: 1, maxLength: 20 };
const nights = { type: "integer", minimum: 1, maximum: 14 };
const guests = { type: "integer", minimum: 1, maximum: 6 };
const price = { type: "integer", minimum: 0, "x-ss-kind": "price" };
const holdId = { type: "string", minLength: 1, maxLength: 40 };
const expiresAt = { type: "string" }; // ISO 8601 UTC date-time

const strictObject = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const stayArgs = { room: roomId, checkIn: date, nights, guests };

export const contracts = {
  search_rooms: {
    effect: "read",
    inputSchema: strictObject({ checkIn: date, nights, guests }),
    outputSchema: strictObject({
      count: { type: "integer", minimum: 0 },
      rooms: {
        type: "array",
        items: strictObject({
          id: roomId,
          name: { type: "string" },
          pricePerNight: price,
          maxGuests: { type: "integer", minimum: 1 },
        }),
      },
      // The nearest free check-in days before and after, only when count is 0 (an empty list otherwise). Records, not strings:
      // the shaped empty screen reads each row's day from the leaf named checkIn (shapeshift-spec.json choices.room.empty).
      nearestDates: { type: "array", maxItems: 2, items: strictObject({ checkIn: date }) },
    }),
  },
  get_room_details: {
    effect: "read",
    inputSchema: strictObject({ room: roomId }),
    outputSchema: strictObject({
      id: roomId,
      name: { type: "string" },
      floor: { type: "integer", minimum: 0 },
      stepFree: { type: ["boolean", "null"] }, // null = not stated
      shower: { type: ["string", "null"] }, // null = not stated
      breakfast: { type: "string" },
      cancellationTerm: { type: "string" },
      cleaningFee: price,
      accessibility: { type: "array", items: { type: "string" } },
    }),
  },
  get_policies: {
    effect: "read",
    inputSchema: strictObject({}),
    outputSchema: strictObject({
      checkInFrom: { type: "string" },
      checkOutBy: { type: "string" },
      taxesIncluded: { type: "boolean" },
      // The model has no clock (D-44): today in hotel time and the first and last check-in it can book.
      today: date,
      bookableFrom: date,
      bookableTo: date,
    }),
  },
  // What a stay costs, computed here and never added up by a page (D-89). The review binds these values.
  // checkIn and guests are echoed so the review can show the whole stay from one answer (information parity, I6/I8).
  quote_stay: {
    effect: "read",
    inputSchema: strictObject(stayArgs),
    outputSchema: strictObject({
      roomCost: price,
      cleaningFee: price,
      total: price,
      currency: { type: "string", minLength: 3, maxLength: 3 }, // ISO 4217, from data/hotel.json
      nights,
      checkIn: date,
      guests,
    }),
  },
  hold_room: {
    effect: "write", // reversible through release_hold
    inputSchema: strictObject(stayArgs),
    outputSchema: strictObject({ holdId, expiresAt }),
    // Fields the runtime confirmation dialog shows, in order (decisions D-42). All labels are copy keys.
    reviewDetails: ["room", "checkIn", "nights", "guests", "holdMinutes"],
  },
  release_hold: {
    effect: "write",
    inputSchema: strictObject({ holdId }),
    outputSchema: strictObject({ ok: { type: "boolean" } }),
    reviewDetails: ["room", "holdId"],
  },
  extend_hold: {
    effect: "write",
    inputSchema: strictObject({ holdId }),
    outputSchema: strictObject({ expiresAt }),
    reviewDetails: ["room", "holdId", "extraMinutes"],
  },
  book_room: {
    effect: "irreversible",
    inputSchema: strictObject({ holdId, ...stayArgs }),
    outputSchema: strictObject({
      bookingId: { type: "string", pattern: "^SB-\\d{4}$" },
      total: price,
      status: { type: "string", enum: ["confirmed"] }, // VALUE ASSUMED: docs name the field only
    }),
    slyReads: ["guestName", "guestEmail"],
    slySchema: strictObject({
      guestName: { type: "string", minLength: 1, maxLength: 100 },
      guestEmail: { type: "string", maxLength: 254, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$" },
    }),
    // Fields the booking is reviewed by, in order (api-contracts §10C, D-39; every fee is shown, I8). The runtime
    // dialog lists all but the slyReads: the guest's name and email are read from the vault by the review screen
    // only (D-111, WCAG 3.3.4) and never pass through the dialog or the agent (R6).
    reviewDetails: ["room", "checkIn", "nights", "guests", "roomCost", "cleaningFee", "total", "cancellation", "guestName", "guestEmail"],
  },
  find_booking: {
    effect: "read", // reconcile target after an unknown book_room outcome
    inputSchema: strictObject({ holdId }),
    // When found, the booking as it was stored: the result screen shows the same fields as after a direct booking (D-160).
    outputSchema: strictObject(
      { found: { type: "boolean" }, bookingId: { type: "string" }, total: price, status: { type: "string", enum: ["confirmed"] } },
      ["found"],
    ),
  },
};
