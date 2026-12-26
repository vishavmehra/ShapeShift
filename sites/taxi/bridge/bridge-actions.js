// The reads this taxi service shares with other agent sites through its action bridge
// (skill templates/bridge/bridge-actions.js, shaped for this site).
// The build names this file in bridge/agent-manifest.json. When another site's assistant calls the
// taxi network, the bridge loads this module in a hidden frame on this origin. That frame has no
// page, so nothing here reads one.
//
// Shared: the rates, places, notices and fares the public pages already show.
// Not shared: bookings and passenger details (one visitor's), and every write (P0: reads only).
// Each read runs the service's own backend on a fresh in-memory store, as a fresh page would. The
// hidden frame shares localStorage with the pages, so it never opens that store.
import { loadData } from "../js/site.js";
import { makeCopy, makeFormat } from "../js/copy.js";
import { createTaxiBackend } from "../backend/taxi-backend.js";
import { memoryStore } from "../backend/stores.js";
import { buildActions } from "../backend/runtime-actions.js";

/**
 * The sites allowed to call these reads, as exact origins with the port. Never "*": the runtime
 * checks this list against the page the visitor is on. Production origins only (D-134): a local run swaps the
 * Steward's for its port when it serves this file (tools/lib/dev-origins.mjs).
 */
export const CALLERS = ["https://shapeshift-steward.pages.dev"];

/** The page's own read actions this bridge shares, by name. get_booking is one visitor's, so it stays out. */
export const SHARED_READS = ["get_service_info", "get_ride_quote"];

/** The bridge calls this with the runtime's registry facade, which has register(definition). */
export async function registerActions(actions) {
  const data = await loadData();
  const site = {
    taxi: data.taxi,
    ...makeCopy(data.copy),
    fmt: makeFormat(data.taxi),
    backend: createTaxiBackend({ ...data, store: memoryStore() }),
  };
  const origin = new URL(import.meta.url).origin;
  const pageBase = new URL("../", import.meta.url).href;
  // A write is never shared: the filter keeps reads only, and the write gate here declines anyway.
  const definitions = buildActions(site, { origin, askWrite: async () => false, pageBase });
  for (const definition of definitions.filter((d) => d.effect === "read" && SHARED_READS.includes(d.name))) {
    actions.register({ ...definition, availability: "bridge", callerOrigins: CALLERS });
  }
}
