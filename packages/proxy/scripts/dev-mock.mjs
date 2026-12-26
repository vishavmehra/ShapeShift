// `npm run dev:mock -w @shapeshift/proxy [site] [--real <provider>] [extra wrangler args]`: serves ONE site (default hotel,
// port 8881; taxi 8882, steward 8883) with the proxy functions. No Durable Object: the in-memory limiter is used (SS_ENV=local).
//   no flag             MOCK mode: no provider key; answers come from src/providers/mock.ts and packages/proxy/mocks/
//   --real <provider>   ONE real provider (nebius or anthropic) from the production chain, keys from packages/proxy/.dev.vars.
//                       It spends that provider's quota: use it for scripts/measure-latency.mjs, never in a loop.
// Shared code, and what the copied site and the bindings are: scripts/lib/dev-site.mjs. All three sites at once: npm run dev.
import { MOCK_BASE, SITES, portsFor, startSite } from './lib/dev-site.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--real');
const real = at >= 0 ? (args[at + 1] ?? '') : null;
const rest = args.filter((_, i) => at < 0 || (i !== at && i !== at + 1));
const site = rest[0] && !rest[0].startsWith('-') ? rest[0] : 'hotel';
if (!SITES.includes(site)) {
  console.error(`usage: dev-mock.mjs [${SITES.join('|')}] [--real nebius|anthropic] [wrangler args]`);
  process.exit(2);
}
const ports = portsFor(MOCK_BASE);
const child = startSite({ site, ports, real, extra: rest.filter((a) => a !== site) });
console.log(`proxy ${real ? `REAL provider ${real}` : 'mock mode'}: http://localhost:${ports[site]}/  (health: /llm/health)`);
child.on('exit', (c) => process.exit(c ?? 1));
