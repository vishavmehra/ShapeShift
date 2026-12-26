/**
 * Where the production smoke run points and whether it may run there. Pure functions, tested in ../targets.pw.ts.
 *
 *   BASE_URL                 the hotel's origin (default http://localhost:8781, the hotel of `npm run dev`). The taxi and the Steward are derived:
 *                            on localhost the next two ports, on a host name with "hotel" in it that word replaced (shapeshift-hotel.pages.dev).
 *   SS_SMOKE_TAXI_URL        the taxi origin when it cannot be derived
 *   SS_SMOKE_STEWARD_URL     the Steward origin when it cannot be derived
 *   SS_SMOKE_REAL=1          needed for any origin that is not localhost: the run then makes real bookings in the demo stores and real model calls
 */
export interface Targets {
  hotel: string;
  taxi: string;
  steward: string;
  /** True when all three are on localhost: a rehearsal against `npm run dev`, which costs nothing. */
  local: boolean;
}
type Env = Readonly<Record<string, string | undefined>>;

export const DEFAULT_BASE = 'http://localhost:8781';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const SITE_OFFSET = { taxi: 1, steward: 2 } as const;

/** The origin of `raw`, or a thrown error naming the variable. Plain http is accepted only on localhost. */
function originOf(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOST.test(url.hostname))) {
    throw new Error(`${name} must be https (plain http only on localhost)`);
  }
  return url.origin;
}

function derive(hotel: string, site: keyof typeof SITE_OFFSET, name: string): string {
  const url = new URL(hotel);
  if (LOCAL_HOST.test(url.hostname)) {
    url.port = String(Number(url.port || (url.protocol === 'https:' ? 443 : 80)) + SITE_OFFSET[site]);
    return url.origin;
  }
  if (!url.hostname.includes('hotel')) throw new Error(`cannot derive the ${site} origin from ${url.hostname}: set ${name}`);
  url.hostname = url.hostname.replace('hotel', site);
  return url.origin;
}

export function resolveTargets(env: Env): Targets {
  const hotel = originOf(env['BASE_URL'] || DEFAULT_BASE, 'BASE_URL');
  const taxi = env['SS_SMOKE_TAXI_URL'] ? originOf(env['SS_SMOKE_TAXI_URL'], 'SS_SMOKE_TAXI_URL') : derive(hotel, 'taxi', 'SS_SMOKE_TAXI_URL');
  const steward = env['SS_SMOKE_STEWARD_URL'] ? originOf(env['SS_SMOKE_STEWARD_URL'], 'SS_SMOKE_STEWARD_URL') : derive(hotel, 'steward', 'SS_SMOKE_STEWARD_URL');
  const local = [hotel, taxi, steward].every((o) => LOCAL_HOST.test(new URL(o).hostname));
  return { hotel, taxi, steward, local };
}

/** '' when the run may go ahead; else why it is refused. A deployed origin gets real bookings and real model calls only on request. */
export function refusal(targets: Targets, env: Env): string {
  if (targets.local || env['SS_SMOKE_REAL'] === '1') return '';
  return [
    `refusing to run against ${targets.hotel}: the booking, taxi, Concierge and Steward specs make real bookings and real model calls there.`,
    'Set SS_SMOKE_REAL=1 to run them on purpose (once, not in a loop: the daily model cap is shared with the judges).',
    'For read-only checks use: node deploy/smoke.mjs <site> --stage1 (health, headers, files) and node deploy/check-deployed-integrity.mjs <site>.',
  ].join('\n');
}

/** The targets of this process: every spec calls this once at load. Throws on a bad URL, so a typo never falls back to production. */
export const targets: Targets = resolveTargets(process.env);
