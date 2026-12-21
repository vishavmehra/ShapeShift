#!/usr/bin/env node
// Local rehearsal of one STAGED site with the production variables from deploy/pages/<site>.toml, throwaway secrets and the real
// Durable Object. No credentials, no network except the loopback. Run `node deploy/stage.mjs <site>` first, then, in two terminals
// from the repository root:
//   1) cd packages/proxy && node ../../node_modules/wrangler/bin/wrangler.js dev -c wrangler.limiter.toml --port 8895 --inspector-port 9231
//   2) node deploy/rehearse.mjs hotel [port, default 8897]
// then `node deploy/smoke.mjs hotel --base http://127.0.0.1:8897 --origin https://shapeshift-hotel.pages.dev` (no --chat: the provider
// keys here are random). `wrangler pages dev` ignores the [env.production] block of the toml, so its variables are passed as
// --binding here; the secrets are random strings made now and never printed. REHEARSE_RELAY_SECRET overrides the relay secret.
// Health may answer 503 for the first seconds while the two processes find each other.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig } from 'wrangler';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [site, port = '8897'] = process.argv.slice(2);
if (!site) {
  console.error('usage: node deploy/rehearse.mjs <site> [port]');
  process.exit(2);
}
const cfg = unstable_readConfig({ config: join(ROOT, 'deploy', 'pages', `${site}.toml`), env: 'production' }, {});
const random = (n) => randomBytes(n).toString('base64');
const bindings = {
  ...cfg.vars,
  SS_SID_SECRET: random(32), SS_IP_SALT: random(16), SS_RELAY_SECRET: process.env.REHEARSE_RELAY_SECRET ?? random(32),
  GEMINI_API_KEY: `throwaway-${random(18)}`, NEBIUS_API_KEY: `throwaway-${random(18)}`,
};
const args = [join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'pages', 'dev', 'site', '--port', port, '--ip', '127.0.0.1', '--inspector-port', String(Number(port) + 1000), '--do', 'LIMITER=Limiter@ss-limiter'];
for (const [name, value] of Object.entries(bindings)) args.push('--binding', `${name}=${value}`);
console.log(`rehearsal: ${site} on http://127.0.0.1:${port} with ${Object.keys(cfg.vars).join(', ')} from deploy/pages/${site}.toml`);
spawn(process.execPath, args, { cwd: join(ROOT, 'dist', 'deploy', site), stdio: 'inherit' });
