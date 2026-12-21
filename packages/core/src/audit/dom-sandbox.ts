// BROWSER ONLY. The real `SandboxPort`: an aria-hidden iframe parked beyond the right edge of
// the viewport (same origin, security.md §4 "Sandbox iframe"). axe-core is self-hosted: its
// script is loaded into the frame on first use, never from a CDN. It must run inside the frame's
// own realm, because axe rejects a Document from another realm (`instanceof Node` fails).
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
}

/** Identifier for the frame's `<title>` (axe `document-title`); never shown, the frame is hidden. */
const FRAME_TITLE = 'ss-audit';

interface PolicyFactory {
  createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): unknown };
}
const axeUrls = new Set<string>();
let axePolicy: ReturnType<PolicyFactory['createPolicy']> | undefined;

/** A script URL the page's Trusted Types policy accepts (CSP `require-trusted-types-for 'script'`). */
function scriptUrl(url: string): string {
  // VERIFY IN BROWSER: a TrustedScriptURL made in the page realm is accepted by the frame's
  // script.src sink (Chromium; Firefox and WebKit only enforce Trusted Types in newer versions).
  const tt = (globalThis as { trustedTypes?: PolicyFactory }).trustedTypes;
  if (tt === undefined) return url;
  axeUrls.add(url);
  axePolicy ??= tt.createPolicy('ss-audit-axe', {
    createScriptURL: (u) => {
      if (!axeUrls.has(u)) throw new Error('script URL not allowed');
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

async function setUp(iframe: HTMLIFrameElement, spec: FrameSpec, deps: DomSandboxDeps): Promise<AuditFrame> {
  // VERIFY IN BROWSER: an about:blank iframe fires `load` once in Chromium, Firefox and WebKit,
  // and Firefox swaps in a fresh document asynchronously, so setup runs after `load`.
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
  const root = doc.createElement('main');
  doc.body.append(root);
  return { document: doc, root, destroy: () => iframe.remove() };
}

export function createDomSandboxPort(deps: DomSandboxDeps): SandboxPort {
  return {
    async open(spec): Promise<AuditFrame> {
      const iframe = deps.host.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      park(iframe, spec);
      try {
        return await setUp(iframe, spec, deps);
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
        script.src = scriptUrl(deps.axeUrl); // same origin, so CSP script-src 'self' allows it
        await loaded(script, () => frame.document.head.append(script));
      }
      if (win.axe === undefined) throw new Error('axe did not load');
      // VERIFY IN BROWSER: axe-core runs against the frame document from inside the frame in
      // Chromium (test/audit/sandbox.pw.ts), Firefox and WebKit.
      return win.axe.run(frame.document, { runOnly: { type: 'tag', values: [...AXE_TAGS] } });
    },

    facts: (frame) => collectFacts(frame.document),
    now: () => performance.now(),
  };
}
