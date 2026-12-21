// BROWSER ONLY. The real Surface (surface.ts): one checked plan becomes a shown screen in four
// steps, and fails closed at each (architecture §8, technical-doc §5.5):
//   render   compile/render: plan + copy + data to catalog elements, or no screen
//   audit    the signed record, else the live sandbox audit (I5, D-77); anything unsure is no screen
//   commit   compile/commit: swap into `<main id="ss-root">`, hide the original, focus the h1
//   listen   taps on the shown screen go to the shell (intents.ts)
// A screen that cannot be shown rejects, and the shell fails open to the original page. Every
// screen carries a generation, so a slow audit never replaces a newer screen (CB-02, CB-03).
import { copyTokens } from '../audit/frame-tokens';
import { auditGate } from '../audit/gate';
import type { PublicKeys } from '../audit/attest';
import { auditInSandbox, type SandboxPort } from '../audit/sandbox';
import { createCommitter } from '../compile/commit';
import { planHash } from '../compile/plan-hash';
import { mountScreen } from '../compile/render/mount';
import { renderPlan } from '../compile/render';
import type { CurrencyOf } from '../compile/render/values';
import { AUDIT_TIMEOUT_MS } from '../config/thresholds';
import type { CatalogHash, CopyTable, Glossary, SafeText, SsError } from '../types';
import { listenForTaps } from './intents';
import type { ScreenIO, Surface } from './surface';

export interface DomSurfaceDeps {
  readonly doc: Document;
  /** `<main id="ss-root" hidden>`: where shaped screens go. */
  readonly root: HTMLElement;
  /** The page's own `<main>`, hidden while a shaped screen shows (D-09). */
  readonly original: HTMLElement;
  readonly copy: CopyTable;
  readonly glossary: Glossary;
  /** Price field leaf name to its currency code (the site knows; the schema does not). */
  readonly currencyOf: CurrencyOf;
  /** The audit frame (audit/dom-sandbox.ts `createDomSandboxPort`). */
  readonly sandbox: SandboxPort;
  /** Public keys for signed audit records. None are shipped yet, so every screen is audited live (D-77). */
  readonly keys?: PublicKeys;
  readonly catalogHash?: CatalogHash;
  readonly viewport?: () => { readonly width: number; readonly height: number };
}

/** An empty status: the one region is cleared, nothing is announced. */
const NOTHING = '' as SafeText;

/** A screen that was not shown, and why in rule names, never in content. */
export class ScreenRefused extends Error {
  readonly errors: readonly SsError[];
  constructor(errors: readonly SsError[]) {
    super('screen refused');
    this.errors = errors;
  }
}

export function createDomSurface(d: DomSurfaceDeps): Surface {
  const committer = createCommitter({ root: d.root, original: d.original });
  const keys = d.keys ?? {};
  // The committer drops any generation older than the last one committed; this counts the ones started.
  let started = 0;
  const viewport = d.viewport ?? (() => ({ width: d.doc.defaultView?.innerWidth ?? 1024, height: d.doc.defaultView?.innerHeight ?? 768 }));

  return {
    root: d.root,
    async show(plan, io: ScreenIO): Promise<void> {
      const generation = (started += 1);
      const rendered = renderPlan(plan, {
        copy: d.copy,
        glossary: d.glossary,
        locale: d.copy.meta.locale,
        plain: io.plain,
        data: io.data,
        currencyOf: d.currencyOf,
      });
      if (!rendered.ok) throw new ScreenRefused(rendered.errors);
      const tree = rendered.value;

      const hash = await planHash(plan);
      const verdict = await auditGate(
        { planHash: hash, catalogHash: d.catalogHash ?? ('unsigned' as CatalogHash) },
        {
          keys,
          liveAudit: async () => {
            const outcome = await auditInSandbox(d.sandbox, {
              lang: io.derived.tokens.locale,
              dir: io.derived.tokens.dir,
              viewport: viewport(),
              timeoutMs: AUDIT_TIMEOUT_MS,
              minTargetPx: io.derived.tokens.targetPx,
              // The mode, theme and text scale on the live root, so the audit frame is laid out as the visitor's screen is.
              tokens: (frameRoot) => copyTokens(d.root, frameRoot),
              // The catalog is defined in the frame's own window (audit/dom-sandbox.ts); the same
              // tree is made there, so the audit sees what the visitor will see.
              populate: (frame) => {
                const inFrame = mountScreen(frame.document, tree);
                if (!inFrame.ok) throw new ScreenRefused(inFrame.errors);
                frame.root.append(inFrame.value.root);
              },
            });
            return outcome.checks;
          },
        },
      );
      if (!verdict.ok) throw new ScreenRefused(verdict.errors);
      if (!io.isCurrent()) return; // a newer screen was asked for while this one was audited

      const mounted = mountScreen(d.doc, tree);
      if (!mounted.ok) throw new ScreenRefused(mounted.errors);
      const outcome = committer.commit(mounted.value, generation, io.errors);
      if (outcome === 'rejected') throw new ScreenRefused([{ code: 'VALIDATION', detail: 'screen has no single h1', at: 'shell.dom-surface' }]);
      if (outcome === 'committed') listenForTaps(mounted.value.root, (tap) => void io.onTap(tap));
    },
    status(text) {
      committer.announce(text ?? NOTHING);
    },
    showOriginal() {
      started += 1;
      committer.showOriginal(started);
    },
  };
}
