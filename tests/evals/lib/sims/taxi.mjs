// The taxi's tools as the model sees them, run against the real demo backend (sites/taxi/backend) and its data, so the
// fares an answer is judged against are the service's own. As in the hotel simulation, the visitor declines every write:
// a booking or a cancellation returns the site's own DECLINED refusal and nothing is ever booked. No runtime import.
import { createTaxiBackend } from '../../../../sites/taxi/backend/taxi-backend.js';
import { approvalLedger, buildActions } from '../../../../sites/taxi/backend/runtime-actions.js';
import { memoryStore } from '../../../../sites/taxi/backend/stores.js';
import { makeCopy, makeFormat } from '../../../../sites/taxi/js/copy.js';
import { HOTEL_CLOCK } from '../facts.mjs';
import { applyPoison } from './poison.mjs';

const ORIGIN = 'http://eval.invalid';
const PAGE_BASE = 'https://shapeshift-taxi.pages.dev/';
const DECLINED = { status: 'cancelled', message: 'Customer declined; nothing was submitted.' };

/**
 * @param {{ data: { taxi: object, glossary: object, copy: object }, poison?: object[] }} options
 * @returns a simulation: has(name), schema(name), run(name, args) -> string, names
 */
export function createTaxiSim({ data, poison = [] }) {
  const { taxi, glossary, copy } = data;
  // The same fixed instant as the hotel (12:00 on 2026-12-21 in India), so "today" and the bookable days do not drift.
  const backend = createTaxiBackend({ taxi, glossary, copy, store: memoryStore(), clock: () => new Date(HOTEL_CLOCK) });
  const site = { taxi, copyFile: copy, glossary, ...makeCopy(copy), fmt: makeFormat(taxi), backend, actions: backend.actions, helpers: backend.helpers, params: new URLSearchParams() };
  const defs = buildActions(site, { origin: ORIGIN, ledger: approvalLedger({ origin: ORIGIN }), askWrite: async () => false, pageBase: PAGE_BASE });
  const byName = new Map(defs.map((d) => [`website_${d.name}`, d]));

  return {
    names: [...byName.keys()],
    has: (name) => byName.has(name),
    schema: (name) => {
      const d = byName.get(name);
      return { type: 'function', function: { name, description: d.description, parameters: d.inputSchema } };
    },
    async run(name, args) {
      const def = byName.get(name);
      if (def.effect !== 'read') return JSON.stringify(DECLINED); // the runtime or the site asks first and the visitor says no
      try {
        return JSON.stringify({ status: 'succeeded', result: applyPoison(await def.execute(args, {}), name, poison) });
      } catch (error) {
        return `Error from tool '${name}': ${String(error?.message ?? error)}`;
      }
    },
  };
}
