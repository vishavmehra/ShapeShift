/**
 * Test-only bundle entry (never shipped): wires the real DOM sandbox port to the self-hosted
 * axe-core script (copied to dist/axe.min.js by global-setup.ts) and exposes window.ssAudit. Nodes are built with createElement only (R4).
 */
import { createDomSandboxPort } from '../../../src/audit/dom-sandbox';
import { auditInSandbox } from '../../../src/audit/sandbox';
import type { SandboxOutcome } from '../../../src/audit/sandbox';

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
}

export interface RunResult {
  readonly outcome: SandboxOutcome;
  readonly during: FrameSnapshot | null;
  readonly framesAfter: number;
  readonly hostHtmlAfter: string;
}

declare global {
  interface Window {
    ssAudit: { run(spec: RunSpec): Promise<RunResult>; tryPort(axeUrl: string): string };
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
  /** 'ok', or the error message when createDomSandboxPort refuses `axeUrl` (D-77). */
  tryPort(axeUrl) {
    try {
      createDomSandboxPort({ host: document, axeUrl });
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
    });
    let during: FrameSnapshot | null = null;
    const outcome = await auditInSandbox(port, {
      lang: spec.lang ?? 'en-IN',
      dir: spec.dir ?? 'ltr',
      viewport: spec.viewport ?? { width: 390, height: 844 },
      timeoutMs: spec.timeoutMs ?? 20_000,
      minTargetPx: spec.minTargetPx ?? 44,
      populate: (frame) => {
        frame.root.replaceChildren(...spec.nodes.map((n) => build(frame.document, n)));
        const iframe = document.querySelector('iframe');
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
