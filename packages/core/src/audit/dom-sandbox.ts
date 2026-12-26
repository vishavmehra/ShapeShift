// BROWSER ONLY. The real `SandboxPort`: an aria-hidden iframe parked beyond the right edge of
// the viewport (same origin, security.md §4 "Sandbox iframe"). axe-core is self-hosted: its
// script is loaded into the frame, never from a CDN. It must run inside the frame's
// own realm, because axe rejects a Document from another realm (`instanceof Node` fails).
// A port that is `warm`ed keeps one frame, lent to one audit at a time and wiped when the audit ends (NEW-12); a frame whose
// audit timed out or failed is discarded and rebuilt cold. A port nobody warms builds and removes a frame per audit.
import { AUDIT_WARM_TIMEOUT_MS } from '../config/thresholds';
import { isAxeScriptUrl, isCatalogScriptUrl } from './axe-url';
import { AXE_TAGS } from './axe-runner';
import type { AxeResultsLike } from './axe-runner';
import { collectFacts } from './collect-facts';
import { FRAME_TITLE, cleanOf, wipe } from './frame-wipe';
import type { Clean } from './frame-wipe';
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

// The URL rules live in axe-url.ts; re-exported so a caller has one import for the sandbox port.
export { CATALOG_FILE, isCatalogScriptUrl } from './axe-url';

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
  // Proven in test/audit/sandbox.pw.ts under the hotel CSP (Trusted Types required) in Chromium, Firefox and
  // WebKit: a module script in an about:blank same-origin frame loads through the ss-audit-axe policy, its `load`
  // event fires after the module ran, and the frame has ss-button and ss-dialog-presenter defined while the page
  // (and a port built without catalogUrl) does not.
  script.src = scriptUrl(url);
  await loaded(script, () => doc.head.append(script));
}

/** The reusable frame. `lent` is true while one audit has it. */
interface Kept {
  readonly iframe: HTMLIFrameElement;
  readonly doc: Document;
  readonly clean: Clean;
  lent: boolean;
}

function newFrame(host: Document, spec: FrameSpec): HTMLIFrameElement {
  const iframe = host.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  park(iframe, spec);
  return iframe;
}

const applySpec = (doc: Document, spec: FrameSpec): void => {
  doc.documentElement.lang = spec.lang;
  doc.documentElement.dir = spec.dir;
};

/** Loads the frame until its stylesheets and the engine are in, ready for a screen. */
async function setUp(iframe: HTMLIFrameElement, spec: FrameSpec, deps: DomSandboxDeps): Promise<Document> {
  // Proven in test/audit/sandbox.pw.ts: an about:blank iframe fires `load` once in Chromium,
  // Firefox and WebKit; Firefox swaps in a fresh document asynchronously, so setup runs after `load`.
  await loaded(iframe, () => deps.host.body.append(iframe));
  const doc = iframe.contentDocument;
  if (doc === null) throw new Error('sandbox frame has no document');
  applySpec(doc, spec);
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
  return doc;
}

/** Loads the self-hosted axe-core into the frame unless it is there already. */
async function loadAxe(doc: Document, axeUrl: string): Promise<AxeLike> {
  const win = doc.defaultView as (Window & { axe?: AxeLike }) | null;
  if (win === null) throw new Error('sandbox frame has no window');
  if (win.axe === undefined) {
    const script = doc.createElement('script');
    script.src = scriptUrl(axeUrl); // same origin, so CSP script-src 'self' allows it
    await loaded(script, () => doc.head.append(script));
  }
  if (win.axe === undefined) throw new Error('axe did not load');
  return win.axe;
}

/**
 * One axe run on a bare screen, so its first-run cost (its rules set up, the engine's first layout of the frame) is paid in the warm-up,
 * outside the stop of the first screen's audit: in WebKit that first run alone took about 3 s of the 4. The result is thrown away and
 * the frame is wiped, so nothing of it is left. Elements only, no text.
 */
async function prime(doc: Document, axe: AxeLike): Promise<void> {
  const clean = cleanOf(doc);
  const main = doc.createElement('main');
  main.append(...['h1', 'p', 'a', 'button', 'input', 'select', 'img'].map((tag) => doc.createElement(tag)));
  doc.body.append(main);
  await axe.run(doc, { runOnly: { type: 'tag', values: [...AXE_TAGS] } });
  wipe(doc, clean);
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

  let kept: Kept | undefined;
  let wanted: FrameSpec | undefined; // set by warm(): keep a frame, and rebuild it after a drop
  let warming: Promise<void> | undefined;
  let building: HTMLIFrameElement | undefined;
  let cancel: (() => void) | undefined;
  let generation = 0; // a drop moves it on, so a warm-up that was dropped cannot install its frame afterwards
  let gaveUp = false; // a warm-up failed: audits use frames of their own until the next drop

  /** The frame is `kept` or the warm-up is dropped; it never rejects (SandboxPort.warm). */
  async function build(spec: FrameSpec): Promise<void> {
    const mine = generation;
    const iframe = newFrame(deps.host, spec);
    building = iframe;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('warm-up timed out')), AUDIT_WARM_TIMEOUT_MS);
      cancel = () => reject(new Error('warm-up dropped'));
    });
    try {
      const doc = await Promise.race([setUp(iframe, spec, own).then(async (d) => (await prime(d, await loadAxe(d, axeUrl)), d)), stop]);
      if (mine !== generation) throw new Error('warm-up dropped');
      kept = { iframe, doc, clean: cleanOf(doc), lent: false };
    } catch {
      iframe.remove(); // a failed or late warm-up must not leave a frame behind; open() builds one of its own
      if (mine === generation) { warming = undefined; gaveUp = true; }
    } finally {
      clearTimeout(timer);
      if (building === iframe) building = undefined;
    }
  }

  /** Drop the kept frame and any warm-up in flight; rebuild cold in the background if asked and the port is kept warm. */
  function drop(rebuild: boolean): void {
    generation += 1;
    gaveUp = false;
    cancel?.();
    building?.remove();
    kept?.iframe.remove();
    kept = undefined;
    warming = rebuild && wanted !== undefined ? build(wanted) : undefined;
  }

  function lend(k: Kept, spec: FrameSpec): AuditFrame {
    k.lent = true;
    park(k.iframe, spec);
    applySpec(k.doc, spec);
    const root = k.doc.createElement('main');
    k.doc.body.append(root);
    const gone = (): void => k.iframe.remove(); // dropped meanwhile: this frame is not reused
    return {
      document: k.doc,
      root,
      destroy: () => {
        if (kept !== k) return gone();
        wipe(k.doc, k.clean);
        k.lent = false;
      },
      discard: () => (kept === k ? drop(true) : gone()),
    };
  }

  return {
    warm(spec) {
      wanted = spec;
      if (gaveUp) return Promise.resolve();
      warming ??= build(spec);
      return warming;
    },

    whenWarm: () => warming ?? Promise.resolve(),

    dispose() {
      wanted = undefined;
      drop(false);
    },

    async open(spec): Promise<AuditFrame> {
      if (kept !== undefined && !kept.lent) {
        // A kept frame already holds its styles, engine and axe, so it would audit a screen with the network gone, which a new frame cannot do
        // (it loads them): offline the shaped screens stop and the original page is shown (flow.md fail-open, FX-08b). The audit fails closed as before.
        // VERIFY IN BROWSER: navigator.onLine is false while the browser is offline (Playwright setOffline, Chromium, Firefox and WebKit; the fault suite FX-08b proves it).
        if (deps.host.defaultView?.navigator.onLine === false) throw new Error('offline');
        return lend(kept, spec);
      }
      // Never warmed, a failed warm-up, or the warm frame is busy with another audit: a frame of its own, as before.
      const iframe = newFrame(deps.host, spec);
      try {
        const doc = await setUp(iframe, spec, own);
        const root = doc.createElement('main');
        doc.body.append(root);
        return { document: doc, root, destroy: () => iframe.remove() };
      } catch (e) {
        iframe.remove(); // a failed open must not leave a frame behind
        throw e;
      }
    },

    async runAxe(frame) {
      const axe = await loadAxe(frame.document, axeUrl);
      // Proven in test/audit/sandbox.pw.ts (Chromium, Firefox, WebKit): axe-core runs against the
      // frame document from inside the frame.
      return axe.run(frame.document, { runOnly: { type: 'tag', values: [...AXE_TAGS] } });
    },

    facts: (frame) => collectFacts(frame.document),
    now: () => performance.now(),
  };
}
