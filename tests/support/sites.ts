/**
 * One place for the local site origins used by the e2e suite. The static server
 * (tests/support/serve.mjs) is started with these ports by playwright.config.ts, so the two
 * cannot drift. Ports follow CLAUDE.md §8.1 and docs/handover.md §2.9.
 *
 * URLs use `localhost`, not 127.0.0.1: the dev-only fault flag (docs/testing.md §7) is allowed on
 * localhost, so tests must run on the same host name a developer uses. The server still binds
 * 127.0.0.1 only.
 */
export const SITE_PORTS = { hotel: 8781, taxi: 8782, steward: 8783 } as const;

export const SITE_URLS = {
  hotel: `http://localhost:${SITE_PORTS.hotel}`,
  taxi: `http://localhost:${SITE_PORTS.taxi}`,
  steward: `http://localhost:${SITE_PORTS.steward}`,
} as const;
