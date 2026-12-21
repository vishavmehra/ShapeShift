// The only script URLs the audit sandbox may load (D-77, security.md §4): the self-hosted axe
// and the engine bundle that registers the catalog in the frame. PURE. The Trusted Types policy
// `ss-audit-axe` and the sandbox port both call these, so a page script or a bad config cannot
// make the policy mint a URL for anything else. One rule, two file names.
/** Fixed file name of the self-hosted copy of axe.min.js, shipped beside the engine bundle. */
export const AXE_FILE = 'audit-axe.js';
/** Fixed file name of the engine bundle, as `build-core` writes it. */
export const CATALOG_FILE = 'shapeshift.js';

/**
 * True only for a URL on exactly `origin`, over the same scheme and port, whose path ends in
 * `/<file>`, with no credentials, query or fragment. An opaque origin ("null": file: or a
 * sandboxed page) never matches: a relative URL cannot resolve against it and an absolute http(s)
 * URL has a real origin that differs from it.
 */
function isOwnScriptUrl(raw: string, origin: string, file: string): boolean {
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
    url.pathname.split('/').pop() === file
  );
}

export const isAxeScriptUrl = (raw: string, origin: string): boolean => isOwnScriptUrl(raw, origin, AXE_FILE);
export const isCatalogScriptUrl = (raw: string, origin: string): boolean => isOwnScriptUrl(raw, origin, CATALOG_FILE);
