// Demo backend for Seabreeze Hotel: pure functions over the demo data plus an injected store.
// No runtime imports. site-actions.js (a later phase) wraps these actions for the runtime.
// Effect levels: read (search_rooms, get_room_details, get_policies, quote_stay, find_booking),
// write (hold_room, release_hold, extend_hold), irreversible (book_room).
// PII (guestName, guestEmail) arrives only as the second argument of book_room, is validated,
// and is dropped. It is never stored, returned or put in an error.
import { contracts } from "./contracts.js";
import { check } from "./schema.js";
import { addDays, nightsOf, todayIn } from "./dates.js";
import { makeCopy, makeFormat } from "../js/copy.js";

export class HotelError extends Error {
  /** @param {string} code  @param {string} field names the argument, never its value */
  constructor(code, field = "", rule = "") {
    super([code, field, rule].filter(Boolean).join(":"));
    this.name = "HotelError";
    this.code = code;
    this.field = field;
    this.rule = rule;
  }
}

const freshState = () => ({ holds: {}, bookings: {}, byHold: {}, counters: { hold: 0, booking: 0 } });

export function createHotelBackend({ hotel, rooms, glossary, copy, store, clock = () => new Date() }) {
  const { t } = makeCopy(copy);
  const fmt = makeFormat(hotel);
  const roomList = rooms.rooms;
  const maxCapacity = Math.max(...roomList.map((r) => r.maxGuests));
  const nameOf = (id) => glossary.names[id].en;
  const termOf = (id) => glossary.locked[id].en;
  const nowMs = () => clock().getTime();
  const holdMs = hotel.holdMinutes * 60_000;

  const findRoom = (id) => {
    const room = roomList.find((r) => r.id === id);
    if (!room) throw new HotelError("ROOM_UNKNOWN", "room");
    return room;
  };

  /** Validate arguments against the action's input schema; name the first bad field. */
  const parse = (action, value) => {
    const [problem] = check(contracts[action].inputSchema, value ?? {});
    if (problem) {
      const field = problem.path.replace(/^\$\.?/, "").split(/[.[]/)[0] ?? "";
      throw new HotelError("VALIDATION", field, problem.rule);
    }
    return value;
  };

  const bookableWindow = () => {
    const today = todayIn(hotel.timeZone, clock());
    return { from: addDays(today, hotel.bookableFromDays), to: addDays(today, hotel.bookableToDays) };
  };
  const inWindow = (date) => {
    const { from, to } = bookableWindow();
    return date >= from && date <= to;
  };
  const isFree = (checkIn, nights) => nightsOf(checkIn, nights).every((d) => !hotel.fullDates.includes(d));

  /** Cost of a stay. Taxes are included in the nightly price (stated once on review). */
  const quote = (roomId, nights) => {
    const room = findRoom(roomId);
    const roomCost = nights * room.pricePerNight;
    return { roomCost, cleaningFee: room.cleaningFee, total: roomCost + room.cleaningFee };
  };

  /** The nearest free check-in day before and the nearest after, ascending (0 to 2 dates). */
  const nearestFreeDates = ({ checkIn, nights, guests }) => {
    if (guests > maxCapacity) return [];
    const nearest = (step) => {
      for (let d = 1; d <= hotel.nearestSearchDays; d += 1) {
        const candidate = addDays(checkIn, step * d);
        if (inWindow(candidate) && isFree(candidate, nights)) return [candidate];
      }
      return [];
    };
    return [...nearest(-1), ...nearest(1)];
  };

  // ponytail: ids wrap after 9000 of each; fine for a demo, widen the pattern if it ever matters.
  const nextId = (state, counter, prefix, start) => {
    const n = 1000 + ((start - 1000 + state.counters[counter]) % 9000);
    state.counters[counter] += 1;
    return `${prefix}${n}`;
  };
  const withState = (fn) => {
    const state = store.load() ?? freshState();
    const result = fn(state);
    store.save(state);
    return result;
  };
  const requireHold = (state, holdId) => {
    const hold = state.holds[holdId];
    if (!hold) throw new HotelError("HOLD_UNKNOWN", "holdId");
    if (hold.state === "booked") throw new HotelError("HOLD_USED", "holdId");
    if (hold.state === "released" || hold.expiresAtMs <= nowMs()) throw new HotelError("HOLD_ENDED", "holdId");
    return hold;
  };
  const iso = (ms) => new Date(ms).toISOString();

  /** The checks hold_room makes before it holds anything. Changes nothing. */
  const checkStay = (args) => {
    const { room: roomId, checkIn, nights, guests } = parse("hold_room", args);
    const room = findRoom(roomId);
    if (guests > room.maxGuests) throw new HotelError("GUESTS_EXCEEDED", "guests");
    if (!inWindow(checkIn)) throw new HotelError("DATE_RANGE", "checkIn");
    if (!isFree(checkIn, nights)) throw new HotelError("DATE_FULL", "checkIn");
    return { roomId, checkIn, nights, guests };
  };
  /** The checks book_room makes on a hold and the stay it is meant for. Changes nothing. */
  const checkBook = (state, args) => {
    const { holdId, room: roomId, checkIn, nights, guests } = parse("book_room", args);
    const hold = requireHold(state, holdId);
    const same = hold.room === roomId && hold.checkIn === checkIn && hold.nights === nights && hold.guests === guests;
    if (!same) throw new HotelError("HOLD_MISMATCH", "holdId");
    return { holdId, roomId, checkIn, nights, guests };
  };
  /**
   * What an action would do, for the confirmation dialog: the read-only check of each write and
   * irreversible action. Throws the same HotelError the action would; changes nothing.
   */
  const preview = (action, args) => {
    const state = store.load() ?? freshState();
    if (action === "hold_room") return checkStay(args);
    if (action === "book_room") {
      const stay = checkBook(state, args);
      return { ...stay, ...quote(stay.roomId, stay.nights) };
    }
    const { holdId } = parse(action, args);
    const hold = state.holds[holdId];
    if (action === "release_hold" && (!hold || hold.state === "booked")) throw new HotelError("HOLD_UNKNOWN", "holdId");
    if (action === "extend_hold") requireHold(state, holdId);
    return { holdId, roomId: hold.room, checkIn: hold.checkIn, nights: hold.nights, guests: hold.guests };
  };

  const actions = {
    search_rooms(args) {
      const { checkIn, nights, guests } = parse("search_rooms", args);
      if (!inWindow(checkIn)) throw new HotelError("DATE_RANGE", "checkIn");
      const open = isFree(checkIn, nights) ? roomList.filter((r) => r.maxGuests >= guests) : [];
      const list = open.map((r) => ({
        id: r.id,
        name: nameOf(r.id),
        pricePerNight: r.pricePerNight,
        maxGuests: r.maxGuests,
      }));
      const nearestDates = list.length === 0 ? nearestFreeDates({ checkIn, nights, guests }).map((day) => ({ checkIn: day })) : [];
      return { count: list.length, rooms: list, nearestDates };
    },

    get_room_details(args) {
      const room = findRoom(parse("get_room_details", args).room);
      const breakfast = {
        included: () => termOf("T.breakfastIncluded"),
        extra: () => t("room.breakfast.extra", { N1: fmt.money(room.breakfastPerPersonPerDay) }),
        none: () => t("room.breakfast.none"),
      }[room.breakfast]();
      return {
        id: room.id,
        name: nameOf(room.id),
        floor: room.floor,
        stepFree: room.stepFree,
        shower: room.shower ? t(`room.shower.${room.shower}`) : null, // null = not stated
        breakfast,
        cancellationTerm: termOf(room.cancellation),
        cleaningFee: room.cleaningFee,
        accessibility: [
          t(`room.access.floor.${room.floor}`),
          ...room.features.map((f) => t(`room.access.${f}`)),
        ],
      };
    },

    get_policies(args) {
      parse("get_policies", args);
      const { from, to } = bookableWindow();
      return {
        checkInFrom: hotel.checkInFrom,
        checkOutBy: hotel.checkOutBy,
        taxesIncluded: hotel.taxesIncluded,
        today: todayIn(hotel.timeZone, clock()),
        bookableFrom: from,
        bookableTo: to,
      };
    },

    /** Prices only: whether the room is free is hold_room's check, so a quote never says "available". */
    quote_stay(args) {
      const { room: roomId, checkIn, nights, guests } = parse("quote_stay", args);
      if (guests > findRoom(roomId).maxGuests) throw new HotelError("GUESTS_EXCEEDED", "guests");
      return { ...quote(roomId, nights), currency: hotel.currency, nights, checkIn, guests };
    },

    hold_room(args) {
      const { roomId, checkIn, nights, guests } = checkStay(args);
      return withState((state) => {
        const id = nextId(state, "hold", hotel.holdPrefix, hotel.holdSeqStart);
        const expiresAtMs = nowMs() + holdMs;
        state.holds[id] = { room: roomId, checkIn, nights, guests, expiresAtMs, state: "held" };
        return { holdId: id, expiresAt: iso(expiresAtMs) };
      });
    },

    release_hold(args) {
      const { holdId } = parse("release_hold", args);
      return withState((state) => {
        const hold = state.holds[holdId];
        if (!hold || hold.state === "booked") return { ok: false };
        hold.state = "released";
        return { ok: true };
      });
    },

    extend_hold(args) {
      const { holdId } = parse("extend_hold", args);
      return withState((state) => {
        const hold = requireHold(state, holdId);
        hold.expiresAtMs = nowMs() + holdMs;
        return { expiresAt: iso(hold.expiresAtMs) };
      });
    },

    book_room(args, slyData) {
      parse("book_room", args);
      const [problem] = check(contracts.book_room.slySchema, slyData ?? {});
      if (problem) {
        throw new HotelError("DETAILS_INVALID", problem.path.replace(/^\$\.?/, ""), problem.rule);
      }
      return withState((state) => {
        const { holdId, roomId, checkIn, nights, guests } = checkBook(state, args);
        const { total } = quote(roomId, nights);
        const bookingId = nextId(state, "booking", hotel.bookingPrefix, hotel.bookingSeqStart);
        state.holds[holdId].state = "booked";
        state.byHold[holdId] = bookingId;
        const status = "confirmed";
        state.bookings[bookingId] = { holdId, room: roomId, checkIn, nights, guests, total, status };
        return { bookingId, total, status };
      });
    },

    find_booking(args) {
      const { holdId } = parse("find_booking", args);
      const state = store.load() ?? freshState();
      const bookingId = state.byHold[holdId];
      const stored = bookingId ? state.bookings[bookingId] : undefined;
      // What was stored, never a guess: a booking saved before status was kept answers without one.
      return stored ? { found: true, bookingId, total: stored.total, ...(stored.status ? { status: stored.status } : {}) } : { found: false };
    },
  };

  return {
    actions,
    contracts,
    helpers: { quote, preview, nearestFreeDates, bookableWindow, nameOf, termOf, roomList, maxCapacity },
  };
}
