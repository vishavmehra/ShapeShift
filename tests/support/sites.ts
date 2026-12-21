/**
 * One place for the local site origins used by the e2e suite. The static server
 * (tests/support/serve.mjs) is started with these ports by playwright.config.ts, so the two
 * cannot drift. Ports follow CLAUDE.md §8.1 and docs/handover.md §2.9.
 *
 * SS_E2E_PORT_BASE=<port> sets the first of three ports (base, base+1, base+2; default 8781), so runs at the same
 * time on one machine each get their own server and results folder. Keep it out of 8881-8883 (dev:mock).
 *
 * URLs use `localhost`, not 127.0.0.1: the dev-only fault flag (docs/testing.md §7) is allowed on
 * localhost, so tests must run on the same host name a developer uses. The server still binds
 * 127.0.0.1 only.
 */
export const DEFAULT_PORT_BASE = 8781;
const DEV_MOCK = { first: 8881, last: 8883 };

function portBase(raw: string | undefined): number {
  if (raw === undefined || raw === '') return DEFAULT_PORT_BASE;
  const base = Number(raw);
  if (!Number.isInteger(base) || base < 1024 || base > 65_000) {
    throw new Error(`SS_E2E_PORT_BASE must be a whole number from 1024 to 65000, got "${raw}"`);
  }
  if (base <= DEV_MOCK.last && base + 2 >= DEV_MOCK.first) {
    throw new Error(`SS_E2E_PORT_BASE ${base} would use a dev:mock port (${DEV_MOCK.first}-${DEV_MOCK.last})`);
  }
  return base;
}

export const PORT_BASE = portBase(process.env['SS_E2E_PORT_BASE']);

export const SITE_PORTS = { hotel: PORT_BASE, taxi: PORT_BASE + 1, steward: PORT_BASE + 2 } as const;

export const SITE_URLS = {
  hotel: `http://localhost:${SITE_PORTS.hotel}`,
  taxi: `http://localhost:${SITE_PORTS.taxi}`,
  steward: `http://localhost:${SITE_PORTS.steward}`,
} as const;
