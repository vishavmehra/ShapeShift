// B-094 core half: which stylesheets of the host page the audit frame must load, so the colours it measures are the
// colours the visitor sees (the catalog paints its own background since 3b5c0f0; a host rule can still change a
// colour pair). The shell passes the result to `createDomSandboxPort({ stylesheets })`. PURE: it reads the document's
// `<link>` list and fetches nothing. Only same-origin links are kept (the sandbox frame is same origin and the CSP
// allows no other style source), and only those that apply to a screen.

/** The slice of a `Document` this reads, so a test needs no browser. */
export interface StyleDoc {
  readonly baseURI: string;
  readonly location: { readonly origin: string };
  querySelectorAll(selector: string): Iterable<{ getAttribute(name: string): string | null; hasAttribute(name: string): boolean }>;
}

/** A media query that never applies to a screen. */
const PRINT_ONLY = /^\s*print\s*$/i;

/** Absolute same-origin hrefs of the host's screen stylesheets, in document order, each once. */
export function hostStylesheets(doc: StyleDoc): readonly string[] {
  const seen = new Set<string>();
  for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
    if (link.hasAttribute('disabled')) continue;
    const media = link.getAttribute('media');
    if (media !== null && PRINT_ONLY.test(media)) continue;
    const href = link.getAttribute('href');
    if (href === null || href.trim() === '') continue;
    let url: URL;
    try {
      url = new URL(href, doc.baseURI);
    } catch {
      continue; // not a URL: nothing to load
    }
    if (url.origin !== doc.location.origin) continue; // a third-party or data: sheet is never loaded into the frame
    seen.add(url.href);
  }
  return [...seen];
}
