// BROWSER ONLY. The real `SandboxPort`: an aria-hidden iframe parked beyond the right edge of
// the viewport (same origin, security.md §4 "Sandbox iframe"). axe-core is self-hosted: its
// script is loaded into the frame on first use, never from a CDN. It must run inside the frame's
// own realm, because axe rejects a Document from another realm (`instanceof Node` fails).
import { isAxeScriptUrl } from './axe-url';
import { AXE_TAGS } from './axe-runner';
import type { AxeResultsLike } from './axe-runner';
import { collectFacts } from './collect-facts';
import type { AuditFrame, FrameSpec, SandboxPort } from './sandbox';

/** The slice of axe-core's API used here. */
export interface AxeLike {
  run(
    context: Document,
    options: { runOnly: { type: 'tag'; values: string[] } },
  ): Promise<AxeResultsLike>;
}

export interface DomSandboxDeps {
  readonly host: Document;
  /** Same-origin URL of the self-hosted axe-core script (`audit-axe.js`, a copy of axe.min.js). */
  readonly axeUrl: string;
  /** Stylesheets the screen needs (tokens.css, components.css), same origin. */
  readonly stylesheets?: readonly string[];
  /** Attributes for the frame's `<html>`, for example `data-ss-mode`. */
  readonly htmlAttrs?: Readonly<Record<string, string>>;
  /**
   * Same-origin URL of the engine bundle (`shapeshift.js`). When given, the frame loads it as a module
   * with `__ssAuditFrame` set, and index.ts registers the catalog in the frame's own realm, so the audit
   * sees the real components and not unknown elements. Without it the frame holds plain HTML only.
   */
  readonly catalogUrl?: string;
}

/** Fixed file name of the engine bundle, as `build-core` writes it. */
export const CATALOG_FILE = 'shapeshift.js';

/** Same rules as `isAxeScriptUrl`, for the engine bundle: this origin, no credentials, query or fragment. */
export function isCatalogScriptUrl(raw: string, origin: string): boolean {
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
    url.pathname.split('/').pop() === CATALOG_FILE
  );
}

/** Identifier for the frame's `<title>` (axe `document-title`); never shown, the frame is hidden. */
const FRAME_TITLE = 'ss-audit';

interface PolicyFactory {
  createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): unknown };
}
let axePolicy: ReturnType<PolicyFactory['createPolicy']> | undefined;
/** The exact engine-bundle URLs a sandbox port was built with; each passed `isCatalogScriptUrl` first. */
const catalogUrls = new Set<string>();

/** A script URL the page's Trusted Types policy accepts (CSP `require-trusted-types-for 'script'`). */
function scriptUrl(url: string): string {
  // Proven in test/audit/sandbox.pw.ts under the hotel CSP (Trusted Types required): a
  // TrustedScriptURL made in the page realm is accepted by the frame's script.src sink in
  // Chromium, Firefox and WebKit, all of which enforce Trusted Types there (Playwright 1.66.1).
  const tt = (globalThis as { trustedTypes?: PolicyFactory }).trustedTypes;
  if (tt === undefined) return url;
  // D-77: the policy mints a URL for the self-hosted audit-axe.js on this origin, and for the engine
  // bundle URL a port was built with (checked on this origin at construction), and nothing else, so a
  // page script that finds the policy by name cannot use it to load other code.
  axePolicy ??= tt.createPolicy('ss-audit-axe', {
    createScriptURL: (u) => {
      if (!isAxeScriptUrl(u, location.origin) && !catalogUrls.has(u)) throw new Error('script URL not allowed');
      return u;
    },
  });
  return axePolicy.createScriptURL(url) as string;
}

function loaded(el: HTMLElement, trigger: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    el.addEventListener('load', () => resolve(), { once: true });
    el.addEventListener('error', () => reject(new Error('frame resource failed')), { once: true });
    trigger();
  });
}

function park(iframe: HTMLIFrameElement, spec: FrameSpec): void {
  const set = (k: string, v: string): void => iframe.style.setProperty(k, v);
  // CSSOM writes, not a style attribute: the page CSP has no 'unsafe-inline' for styles.
  set('position', 'fixed');
  set('top', '0');
  set('left', '100%'); // just past the right edge: laid out normally, never on screen
  set('width', `${spec.viewport.width}px`);
  set('height', `${spec.viewport.height}px`);
  set('border', '0');
  set('pointer-events', 'none');
}

/**
 * Register the catalog in the frame's realm: flag the frame, then run the same bundle there as a module.
 * The flag is how the bundle knows it is the audit copy (index.ts); it carries no data.
 */
async function loadCatalog(iframe: HTMLIFrameElement, doc: Document, url: string): Promise<void> {
  const win = iframe.contentWindow as (Window & { __ssAuditFrame?: boolean }) | null;
  if (win === null) throw new Error('sandbox frame has no window');
  win.__ssAuditFrame = true;
  const script = doc.createElement('script');
  script.type = 'module';
  // VERIFY IN BROWSER: a module script in an about:blank same-origin frame loads under script-src 'self' and the
  // ss-audit-axe Trusted Types policy, and its `load` event fires after the module ran. Seen once by hand on
  // 2026-12-21 in Chromium, Firefox and WebKit under the hotel CSP (the frame had ss-button and ss-dialog-presenter
  // defined, the page did not); a durable case belongs in test/audit/sandbox.pw.ts.
  script.src = scriptUrl(url);
  await loaded(script, () => doc.head.append(script));
}

async function setUp(iframe: HTMLIFrameElement, spec: FrameSpec, deps: DomSandboxDeps): Promise<AuditFrame> {
  // Proven in test/audit/sandbox.pw.ts: an about:blank iframe fires `load` once in Chromium,
  // Firefox and WebKit; Firefox swaps in a fresh document asynchronously, so setup runs after `load`.
  await loaded(iframe, () => deps.host.body.append(iframe));
  const doc = iframe.contentDocument;
  if (doc === null) throw new Error('sandbox frame has no document');
  doc.documentElement.lang = spec.lang;
  doc.documentElement.dir = spec.dir;
  for (const [k, v] of Object.entries(deps.htmlAttrs ?? {})) doc.documentElement.setAttribute(k, v);
  doc.title = FRAME_TITLE;
  await Promise.all(
    (deps.stylesheets ?? []).map((href) => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      return loaded(link, () => doc.head.append(link));
    }),
  );
  if (deps.catalogUrl !== undefined) await loadCatalog(iframe, doc, deps.catalogUrl);
  const root = doc.createElement('main');
  doc.body.append(root);
  return { document: doc, root, destroy: () => iframe.remove() };
}

export function createDomSandboxPort(deps: DomSandboxDeps): SandboxPort {
  // Fail at construction, not at the first audit: a wrong URL here is a build mistake, and the
  // caller then has no sandbox, so no screen is shown without a signed record (I5, fail closed).
  const axeUrl = new URL(deps.axeUrl, deps.host.baseURI).href;
  if (!isAxeScriptUrl(axeUrl, deps.host.defaultView?.location.origin ?? 'null')) {
    throw new Error('axeUrl must be the same-origin audit-axe.js');
  }
  const origin = deps.host.defaultView?.location.origin ?? 'null';
  const catalogUrl = deps.catalogUrl === undefined ? undefined : new URL(deps.catalogUrl, deps.host.baseURI).href;
  if (catalogUrl !== undefined) {
    if (!isCatalogScriptUrl(catalogUrl, origin)) throw new Error('catalogUrl must be the same-origin shapeshift.js');
    catalogUrls.add(catalogUrl);
  }
  const own: DomSandboxDeps = catalogUrl === undefined ? deps : { ...deps, catalogUrl };
  return {
    async open(spec): Promise<AuditFrame> {
      const iframe = deps.host.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      park(iframe, spec);
      try {
        return await setUp(iframe, spec, own);
      } catch (e) {
        iframe.remove(); // a failed open must not leave a frame behind
        throw e;
      }
    },

    async runAxe(frame) {
      const win = frame.document.defaultView as (Window & { axe?: AxeLike }) | null;
      if (win === null) throw new Error('sandbox frame has no window');
      if (win.axe === undefined) {
        const script = frame.document.createElement('script');
        script.src = scriptUrl(axeUrl); // same origin, so CSP script-src 'self' allows it
        await loaded(script, () => frame.document.head.append(script));
      }
      if (win.axe === undefined) throw new Error('axe did not load');
      // Proven in test/audit/sandbox.pw.ts (Chromium, Firefox, WebKit): axe-core runs against the
      // frame document from inside the frame.
      return win.axe.run(frame.document, { runOnly: { type: 'tag', values: [...AXE_TAGS] } });
    },

    facts: (frame) => collectFacts(frame.document),
    now: () => performance.now(),
  };
}
