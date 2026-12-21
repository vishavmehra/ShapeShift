// D-141: which client address the per-IP limiter keys on.
// Direct requests: CF-Connecting-IP, which only Cloudflare's edge can set. Behind a relay that address is the relay's own egress,
// so every visitor would share one bucket. A relay can therefore vouch for the real address, but only by showing the shared
// secret (SS_RELAY_SECRET) in a header. The forwarded address is trusted on that proof alone; with no secret configured, no
// header, or a wrong one, it is ignored. The secret and the forwarded address are never logged or echoed (log.ts is a closed set).
import { RELAY_HEADERS } from './config';
import type { Config } from './config-parse';
import { safeEqual } from './crypto';
import { ipKey } from './ip';

export async function clientIp(request: Request, cfg: Pick<Config, 'relaySecret'>): Promise<string> {
  const connecting = ipKey(request.headers.get('CF-Connecting-IP'));
  const sent = request.headers.get(RELAY_HEADERS.secret);
  if (cfg.relaySecret === null || !sent || !(await safeEqual(cfg.relaySecret, sent))) return connecting;
  const forwarded = ipKey(request.headers.get(RELAY_HEADERS.ip)); // one address; a list or garbage is 'unknown'
  return forwarded === 'unknown' ? connecting : forwarded;
}
