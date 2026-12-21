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
    }),
  },
  get_room_details: {
    effect: "read",
    inputSchema: strictObject({ room: roomId }),
    outputSchema: strictObject({
      id: roomId,
      name: { type: "string" },
      floor: { type: "integer", minimum: 0 },
      stepFree: { type: "boolean" },
      shower: { type: "string" },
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
    }),
  },
  hold_room: {
    effect: "write", // reversible through release_hold
    inputSchema: strictObject(stayArgs),
    outputSchema: strictObject({ holdId, expiresAt }),
  },
  release_hold: {
    effect: "write",
    inputSchema: strictObject({ holdId }),
    outputSchema: strictObject({ ok: { type: "boolean" } }),
  },
  extend_hold: {
    effect: "write",
    inputSchema: strictObject({ holdId }),
    outputSchema: strictObject({ expiresAt }),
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
    // OPEN (docs disagree, reported to the orchestrator): the runtime reviewDetails list.
    // api-contracts §10C lists room, checkIn, nights, guests, roomCost, cleaningFee, total,
    // cancellation. constraints §18.1 lists room, checkIn, nights, guests, total, cancellation.
    // Deliberately not set here until the owner decides.
  },
  find_booking: {
    effect: "read", // reconcile target after an unknown book_room outcome
    inputSchema: strictObject({ holdId }),
    outputSchema: strictObject({ found: { type: "boolean" }, bookingId: { type: "string" } }, ["found"]),
  },
};
