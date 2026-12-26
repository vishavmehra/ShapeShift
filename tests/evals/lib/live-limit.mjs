// How many cases a run covers (NEW-18): a live run goes to Nebius and is small by default.

/** A live run covers this many cases unless --limit, --cases or --all say otherwise. */
export const LIVE_DEFAULT_LIMIT = 5;

/**
 * @param {'mock'|'live'} mode
 * @param {{ limit?: number, only?: string[], all?: boolean }} o
 * @return {number|undefined} the limit to pass to runSet; undefined means no limit
 */
export function limitFor(mode, { limit, only, all }) {
  if (limit) return limit;
  return mode === 'live' && !only && !all ? LIVE_DEFAULT_LIMIT : undefined;
}
