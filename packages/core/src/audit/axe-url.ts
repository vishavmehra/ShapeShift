// The one script URL the audit sandbox may load (D-77, security.md §4). PURE. The Trusted Types
// policy `ss-audit-axe` and the sandbox port both call this, so a page script or a bad config cannot
// make the policy mint a URL for anything else.
/** Fixed file name of the self-hosted copy of axe.min.js, shipped beside the engine bundle. */
export const AXE_FILE = 'audit-axe.js';

/**
 * True only for a URL on exactly `origin`, over the same scheme and port, whose path ends in
 * `/audit-axe.js`, with no credentials, query or fragment. An opaque origin ("null": file: or a
 * sandboxed page) never matches: a relative URL cannot resolve against it and an absolute http(s)
 * URL has a real origin that differs from it.
 */
export function isAxeScriptUrl(raw: string, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return false;
  }
  return (
    url.origin === origin &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    url.pathname.split('/').pop() === AXE_FILE
  );
}
