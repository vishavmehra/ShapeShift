// BROWSER ONLY. The real Surface (surface.ts): one checked plan becomes a shown screen in four
// steps, and fails closed at each (architecture §8, technical-doc §5.5):
//   render   compile/render: plan + copy + data to catalog elements, or no screen
//   audit    the signed record, else the live sandbox audit (I5, D-77); anything unsure is no screen
//   commit   compile/commit: swap into `<main id="ss-root">`, hide the original, focus the h1
//   listen   taps on the shown screen go to the shell (intents.ts)
// A screen that cannot be shown rejects, and the shell fails open to the original page. Every
// screen carries a generation, so a slow audit never replaces a newer screen (CB-02, CB-03).
import { copyTokens } from '../audit/frame-tokens';
import { setCatalogCopy } from '../catalog/catalog-copy';
import { TRUST_COPIED_EVENT } from '../catalog/ss-trust';
import { auditGate } from '../audit/gate';
import type { RecordStore } from '../audit/record-store';
import type { Spans } from '../obs/spans';
import type { PublicKeys } from '../audit/attest';
import { auditInSandbox, type SandboxPort } from '../audit/sandbox';
import { createCommitter } from '../compile/commit';
import { bindStepperStatus } from '../dom/stepper-status';
import { planHash } from '../compile/plan-hash';
import { mountScreen } from '../compile/render/mount';
import { renderPlan, type RenderEnv } from '../compile/render';
import { primeCopy, type ResolvedCopy } from '../compile/render/resolved-copy';
import { makeTexts } from '../compile/render/texts';
import type { CurrencyOf } from '../compile/render/values';
import { AUDIT_TIMEOUT_MS } from '../config/thresholds';
import type { CatalogHash, CopyKey, CopyTable, Glossary, SafeText, SsError } from '../types';
import { createAlertRegion } from './alert-region';
import { listenForTaps, valuesIn } from './intents';
import { rememberKeys } from '../debug/audit-record';
import { clearLook } from './modes';
import { createPageMeta } from './page-meta';
import { gateFor } from './screen-gate';
import { createSkeleton } from './skeleton';
import { spokenSource } from './spoken-source';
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
  /** The signed records the site ships (audit/record-store.ts). Null or absent: no shipped record, so every screen is audited live (D-77). */
  readonly records?: RecordStore | null;
  /** Public keys when there is no record store. With neither, every screen is audited live (D-77). */
  readonly keys?: PublicKeys;
  readonly catalogHash?: CatalogHash;
  /** The table for a locale (`buildCopyTables(...).for`): screens drawn in another language use that language's words (B11). Absent: `copy` always. */
  readonly copyFor?: (locale: string) => CopyTable;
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

/** Puts typed values back into the fields of the screen just committed. */
function keepTyped(root: ParentNode, typed: Readonly<Record<string, string>>): void {
  for (const [field, value] of Object.entries(typed)) {
    const el = root.querySelector<HTMLElement>(`[data-ss-field="${field}"]`);
    if (el !== null && value !== '') Reflect.set(el, 'value', value);
  }
}

export function createDomSurface(d: DomSurfaceDeps): Surface {
  const committer = createCommitter({ root: d.root, original: d.original });
  const alert = createAlertRegion(d.doc, d.root);
  const skeleton = createSkeleton({ doc: d.doc, root: d.root, original: d.original }); // VERIFY IN BROWSER: see shell/skeleton.ts
  const pageMeta = createPageMeta(d.doc); // the page's own language and title, kept for Show original
  // The committer drops any generation older than the last one committed; this counts the ones started.
  let started = 0;
  let wordsOf: CopyTable | null = null; // the table the catalog's own words follow
  const viewport = d.viewport ?? (() => ({ width: d.doc.defaultView?.innerWidth ?? 1024, height: d.doc.defaultView?.innerHeight ?? 768 }));

  const resolved: ResolvedCopy = new Map(); // words resolved ahead of time and by earlier screens (T-535); the site's own copy only
  const page = d.doc.documentElement;
  rememberKeys(d.records?.keys ?? d.keys); // `ShapeShift.publicKey` answers with the key the gate verifies with; no store and no keys: '' (T-268). A public key, nothing private.
  let spans: Spans | undefined; // given by the shell once the ports are up (useSpans)
  return {
    root: d.root,
    page,
    useSpans(next) {
      spans = next;
    },
    async show(plan, io: ScreenIO): Promise<void> {
      const generation = (started += 1);
      const copy = d.copyFor?.(io.derived.tokens.locale) ?? d.copy;
      if (copy !== wordsOf) {
        // The catalog's own words (ss-date's months...) change with the screens' language, from the same table.
        wordsOf = copy;
        if (d.copyFor !== undefined) setCatalogCopy({ meta: copy.meta, ...Object.fromEntries(copy.entries) });
      }
      const env: RenderEnv = {
        copy,
        glossary: d.glossary,
        locale: copy.meta.locale,
        plain: io.plain,
        data: io.data,
        vault: io.vault,
        answers: io.answers, // Back and a mode switch draw what the visitor already answered (B-110)
        currencyOf: d.currencyOf,
        resolved,
        ...(io.chrome === undefined ? {} : { chrome: io.chrome }),
      };
      const rendered = renderPlan(plan, env);
      if (!rendered.ok) throw new ScreenRefused(rendered.errors);
      const tree = rendered.value;

      const hash = await planHash(plan);
      // A shipped record for this exact plan skips the live audit when its signature checks out; any doubt runs the audit (I5).
      // The paused-Book chrome (B-129: a reason and Check again) is not in the chrome contract the build audited (audit/chrome-contract.ts), so a signed
      // record cannot vouch for that screen: it is always audited live (I5, fail closed).
      const gate = gateFor(io.chrome?.unsure === undefined ? d : { ...d, records: null }, hash);
      const verdict = await auditGate(
        gate.input,
        {
          keys: gate.keys,
          ...(spans === undefined ? {} : { spans }),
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
      // The same page drawn again keeps what the visitor typed on it (the renderer starts every field empty).
      const typed = io.redraw === undefined ? undefined : valuesIn(d.root);
      const outcome = committer.commit(mounted.value, generation, io.errors, io.redraw?.focusAction);
      if (outcome === 'committed' && typed !== undefined) keepTyped(mounted.value.root, typed);
      if (outcome === 'rejected') throw new ScreenRefused([{ code: 'VALIDATION', detail: 'screen has no single h1', at: 'shell.dom-surface' }]);
      if (outcome === 'committed') {
        listenForTaps(mounted.value.root, (tap) => void io.onTap(tap));
        // "Ask someone I trust" copied the summary: say so through the screen's one live region (S-53).
        mounted.value.root.addEventListener(TRUST_COPIED_EVENT, (e) => committer.announce((e as CustomEvent<{ text: SafeText }>).detail.text));
        // A stepper press is one line, "Nights: 3", through the same one status line; only its own label and whole number are said (B-054).
        const texts = makeTexts(env);
        bindStepperStatus(mounted.value.root, (words) => void (words !== '' && committer.announce(words as SafeText)), (label, value) => {
          try {
            return texts.key('field.stepper.value' as CopyKey, { extra: { label, value: Number(value) } });
          } catch {
            return ''; // a table without the key says nothing: never a made-up line
          }
        });
        pageMeta.show(tree, copy);
        // Focus is on the h1 now: whoever reads the screen (speech) or follows it (the Concierge) is told in the same task.
        // `via` is 'none' only for a refused screen, which was thrown above: a committed one passed by a signature or by the live audit (I5).
        const evidence = verdict.via === 'none' ? {} : { gate: { via: verdict.via, catalogHash: gate.input.catalogHash, ...(verdict.via === 'signature' && gate.input.record !== undefined ? { ts: gate.input.record.ts, record: gate.input.record } : {}) } };
        io.committed?.({ plan, source: spokenSource(makeTexts(env)), ...evidence });
      }
    },
    status(text) {
      committer.announce(text ?? NOTHING);
    },
    alert,
    skeleton,
    prime(keys, how) {
      const copy = d.copyFor?.(how.locale) ?? d.copy; // the table `show` will use, and its locale: the same slot
      primeCopy(resolved, copy, d.glossary, copy.meta.locale, how.plain, keys);
    },
    showOriginal() {
      alert(null);
      skeleton.cancel();
      clearLook(page); // the original page as the site made it; the next mode switch or start writes the look again
      started += 1;
      committer.showOriginal(started);
      pageMeta.restore();
    },
  };
}
