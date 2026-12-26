// `npm run dev` (technical-doc §8, T-717): hotel, steward and taxi together on the e2e ports, each with the proxy functions
// in MOCK mode (canned answers from packages/proxy/mocks/, the in-memory limiter, no key, no quota).
//   hotel   http://localhost:8781     taxi   http://localhost:8782     steward   http://localhost:8783
// These are the ports of the e2e static server (tests/support/sites.ts), and Playwright REUSES whatever already answers on them
// (playwright.config.ts: reuseExistingServer). So stop this before `npm run e2e`, or give the e2e run its own ports:
//   SS_E2E_PORT_BASE=8791 npm run e2e        or move this one:   SS_DEV_PORT_BASE=8981 npm run dev
// A port that already answers stops the start (nothing is replaced). Ctrl+C stops all three.
import { createServer } from 'node:net';
import { E2E_BASE, MOCK_BASE, SITES, portsFor, startSite } from './lib/dev-site.mjs';

const raw = process.env.SS_DEV_PORT_BASE ?? '';
const base = raw === '' ? E2E_BASE : Number(raw);
if (!Number.isInteger(base) || base < 1024 || base > 65_000) {
  console.error(`SS_DEV_PORT_BASE must be a whole number from 1024 to 65000, got "${raw}"`);
  process.exit(2);
}
if (base <= MOCK_BASE + 2 && base + 2 >= MOCK_BASE) {
  console.error(`SS_DEV_PORT_BASE ${base} would use a dev:mock port (${MOCK_BASE}-${MOCK_BASE + 2})`);
  process.exit(2);
}
const ports = portsFor(base);

const free = (port) =>
  new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });
for (const site of SITES) {
  if (!(await free(ports[site]))) {
    console.error(`port ${ports[site]} (${site}) is already in use: stop what is there (an e2e server? \`npm run dev\` twice?) or set SS_DEV_PORT_BASE`);
    process.exit(1);
  }
}

const children = SITES.map((site) => startSite({ site, ports }));
const stop = (code) => {
  for (const c of children) c.kill();
  process.exit(code);
};
children.forEach((c) => c.on('exit', (code) => stop(code ?? 1)));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
console.log(SITES.map((s) => `${s} http://localhost:${ports[s]}/`).join('   ') + '\nproxy mock mode on all three (health: /llm/health). Stop before npm run e2e, or see the header of scripts/dev.mjs.');
