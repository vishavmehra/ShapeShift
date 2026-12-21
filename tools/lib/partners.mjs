// Whether tools/conformance.mjs should read a partner site's published files over the network.
// Committed site files name production origins only (D-134), and those sites are not deployed yet, so the
// check is off until SS_PARTNERS_LIVE=1. CI leaves it off until the sites are deployed.
export function partnerPlan(url, env = process.env) {
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(url)) {
    return { run: false, reason: 'a localhost partner is not running here' };
  }
  if (env.SS_PARTNERS_LIVE !== '1') {
    return { run: false, reason: 'production partner not deployed yet (set SS_PARTNERS_LIVE=1 to check it)' };
  }
  return { run: true };
}
