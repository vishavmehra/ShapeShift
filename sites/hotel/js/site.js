// Loads the site's data and copy, and wires the demo backend to browser storage.
// Page scripts call loadSite() and use the result; they never format strings themselves.
import { makeCopy, makeFormat } from "./copy.js";
import { createHotelBackend } from "../backend/hotel-backend.js";
import { webStore } from "../backend/stores.js";
import { guestDraft } from "./draft.js";

const getJson = async (path) => {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
};

/** One JSON value kept in sessionStorage under a key. */
const slot = (key) => ({
  get: () => {
    const raw = sessionStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  },
  set: (value) => sessionStorage.setItem(key, JSON.stringify(value)),
  clear: () => sessionStorage.removeItem(key),
});

/** The site's data and copy tables, for the pages and for the action bridge (bridge/bridge-actions.js). */
export async function loadData() {
  const [hotel, rooms, glossary, copy] = await Promise.all([
    getJson("../data/hotel.json"),
    getJson("../data/rooms.json"),
    getJson("../glossary.json"),
    getJson("../copy/en.json"),
  ]);
  return { hotel, rooms, glossary, copy };
}

export async function loadSite() {
  const { hotel, rooms, glossary, copy } = await loadData();
  const backend = createHotelBackend({ hotel, rooms, glossary, copy, store: webStore(localStorage) });
  const draft = guestDraft(slot("seabreeze.draft.v1"));
  // "Start again" (a link marked data-restart) drops the draft, with the guest details in it,
  // and gives the held room back. Booking success clears it too (js/review.js).
  globalThis.document?.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-restart]")) return;
    const held = draft.get()?.holdId;
    if (held) backend.actions.release_hold({ holdId: held });
    draft.clear();
  });
  return {
    hotel,
    rooms: rooms.rooms,
    // The copy table and glossary as files, for SHAPESHIFT, which merges the table with its own.
    copyFile: copy,
    glossary,
    ...makeCopy(copy),
    fmt: makeFormat(hotel),
    backend,
    actions: backend.actions,
    helpers: backend.helpers,
    // The booking in progress. Holds the guest's name and email until the booking is made, the
    // visitor starts again or the hold ends (js/draft.js), for this tab only (sessionStorage).
    // The demo backend itself never stores them.
    draft,
    // The last confirmed booking: reference and stay only, no personal details.
    receipt: slot("seabreeze.receipt.v1"),
    params: new URLSearchParams(location.search),
  };
}
