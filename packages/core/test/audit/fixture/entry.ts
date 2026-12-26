/**
 * Test-only bundle entry (never shipped): wires the real DOM sandbox port to the self-hosted
 * axe-core script (copied to dist/axe.min.js by global-setup.ts) and exposes window.ssAudit. Nodes are built with createElement only (R4).
 */
import { createDomSandboxPort } from '../../../src/audit/dom-sandbox';
import { collectFacts } from '../../../src/audit/collect-facts';
import { copyTokens } from '../../../src/audit/frame-tokens';
import { auditInSandbox } from '../../../src/audit/sandbox';
import type { SandboxOutcome } from '../../../src/audit/sandbox';
import { applyTokens, deriveFor } from '../../../src/shell/modes';
import type { Mode } from '../../../src/shell/modes';
import './reuse';

export interface NodeSpec {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly text?: string;
  readonly children?: readonly NodeSpec[];
}

export interface RunSpec {
  readonly nodes: readonly NodeSpec[];
  readonly lang?: string;
  readonly dir?: 'ltr' | 'rtl';
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly stylesheets?: readonly string[];
  readonly minTargetPx?: number;
  readonly timeoutMs?: number;
  /**
   * The visitor's mode. The page does what the shell does: `applyTokens` on a live root, then the
   * audit copies them onto the frame. The target floor defaults to that mode's. Omitted: no tokens.
   */
  readonly mode?: Mode;
  /** The high-contrast token (data-ss-theme="high-contrast"). */
  readonly highContrast?: boolean;
  /** Leave the frame without tokens although `mode` sets the floor: what the audit did before. */
  readonly skipTokens?: boolean;
  /** Build the port with `catalogUrl`: the frame then runs the engine bundle and defines the catalog. */
  readonly catalog?: boolean;
}

export interface FrameSnapshot {
  readonly ariaHidden: string | null;
  readonly tabIndex: number;
  readonly left: number;
  readonly hostWidth: number;
  readonly innerWidth: number;
  readonly lang: string;
  readonly dir: string;
  readonly title: string;
  /** Heights of the frame's `<button>` elements at populate time, in CSS px. */
  readonly buttonHeights: readonly number[];
  /** Which of ss-button and ss-dialog-presenter are defined in the frame's window, and in the host's. */
  readonly definedInFrame: readonly string[];
  readonly definedInHost: readonly string[];
  /** A probe `<ss-button label>` made in the frame drew its native button there. */
  readonly probeUpgraded: boolean;
  /** The frame's HTMLInputElement is the host's. False in every browser: the frame is another realm. */
  readonly realmShared: boolean;
  /** Names `collectFacts` found for the frame's controls, in document order (empty string: no name). */
  readonly controlNames: readonly string[];
}

export interface RunResult {
  readonly outcome: SandboxOutcome;
  readonly during: FrameSnapshot | null;
  readonly framesAfter: number;
  readonly hostHtmlAfter: string;
}

declare global {
  interface Window {
    ssAudit: { run(spec: RunSpec): Promise<RunResult>; tryPort(axeUrl: string, catalogUrl?: string): string };
  }
}

function build(doc: Document, spec: NodeSpec): HTMLElement {
  const el = doc.createElement(spec.tag);
  for (const [k, v] of Object.entries(spec.attrs ?? {})) el.setAttribute(k, v);
  if (spec.text !== undefined) el.textContent = spec.text;
  for (const child of spec.children ?? []) el.append(build(doc, child));
  return el;
}

window.ssAudit = {
  /** 'ok', or the error message when createDomSandboxPort refuses `axeUrl` or `catalogUrl` (D-77). */
  tryPort(axeUrl, catalogUrl) {
    try {
      createDomSandboxPort({ host: document, axeUrl, ...(catalogUrl === undefined ? {} : { catalogUrl }) });
      return 'ok';
    } catch (e) {
      return e instanceof Error ? e.message : 'error';
    }
  },
  async run(spec) {
    const port = createDomSandboxPort({
      host: document,
      axeUrl: new URL('./dist/audit-axe.js', location.href).href,
      stylesheets: (spec.stylesheets ?? []).map((h) => new URL(h, location.href).href),
      ...(spec.catalog === true ? { catalogUrl: new URL('./dist/shapeshift.js', location.href).href } : {}),
    });
    let during: FrameSnapshot | null = null;
    const outcome = await auditInSandbox(port, {
      lang: spec.lang ?? 'en-IN',
      dir: spec.dir ?? 'ltr',
      viewport: spec.viewport ?? { width: 390, height: 844 },
      timeoutMs: spec.timeoutMs ?? 20_000,
      minTargetPx: spec.minTargetPx ?? (spec.mode === undefined ? 44 : deriveFor(spec.mode).tokens.targetPx),
      tokens: (frameRoot) => {
        if (spec.mode === undefined || spec.skipTokens === true) return;
        const derived = deriveFor(spec.mode);
        const live = document.createElement('main'); // stands for `<main id="ss-root">`
        applyTokens(live, spec.mode, spec.highContrast === true ? { ...derived, tokens: { ...derived.tokens, contrast: 'high' } } : derived);
        copyTokens(live, frameRoot);
      },
      populate: (frame) => {
        frame.root.replaceChildren(...spec.nodes.map((n) => build(frame.document, n)));
        const iframe = document.querySelector('iframe');
        const names = ['ss-button', 'ss-dialog-presenter'];
        const definedIn = (w: Window | null): string[] => names.filter((n) => w?.customElements.get(n) !== undefined);
        const probe = frame.document.createElement('ss-button');
        probe.setAttribute('label', 'Probe');
        frame.root.append(probe);
        const probeUpgraded = probe.querySelector('button') !== null;
        probe.remove();
        const root = frame.document.documentElement;
        during = {
          ariaHidden: iframe?.getAttribute('aria-hidden') ?? null,
          tabIndex: iframe?.tabIndex ?? 0,
          left: iframe?.getBoundingClientRect().left ?? -1,
          hostWidth: document.documentElement.clientWidth,
          innerWidth: frame.document.defaultView?.innerWidth ?? 0,
          lang: root.lang,
          dir: root.dir,
          title: frame.document.title,
          definedInFrame: definedIn(frame.document.defaultView),
          definedInHost: definedIn(window),
          probeUpgraded,
          realmShared: frame.document.defaultView?.HTMLInputElement === HTMLInputElement,
          controlNames: collectFacts(frame.document).controls.map((c) => c.name.trim()),
          buttonHeights: Array.from(frame.document.querySelectorAll('button'), (b) => Math.round(b.getBoundingClientRect().height)),
        };
      },
    });
    return {
      outcome,
      during,
      framesAfter: document.querySelectorAll('iframe').length,
      hostHtmlAfter: document.getElementById('host')?.innerHTML ?? '',
    };
  },
};
