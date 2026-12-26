// Site mode entry: the ports (boot.ts), then the shell on them. Any failure (a bad FlowGraph or copy
// file, a runtime without a seam) returns `ok: false` with nothing attached, so the original page
// stays as it is (technical-doc §7.7).
import { attachRuntime } from '../boot';
import { findDialogHost, type DialogHost } from '../ports/dialog-host';
import type { CopyText } from '../ports/dialog-presenters';
import type { PortOptions, RuntimePorts } from '../ports/port-options';
import type { SsError } from '../types';
import type { AttachOptions } from '../types/public-api';
import { createVault } from '../vault/vault';
import { prepareSite, type SiteFiles } from './prepare';
import { startSiteMode, type SiteMode, type SiteModeDeps } from './site-mode';

export type SiteOptions = PortOptions &
  SiteFiles &
  Pick<SiteModeDeps, 'surface' | 'mode' | 'needs' | 'siteLocale' | 'storeDeps' | 'flowLog' | 'onFailOpen' | 'targets' | 'other' | 'now' | 'onVisible' | 'onScreen' | 'onScreenStart'> & {
    /** A confirmation or consent dialog is opening (extensions.ts: speech stops). */
    readonly onDialog?: () => void;
  };

export type SiteBoot =
  | { readonly ok: true; readonly ports: RuntimePorts; readonly site: SiteMode; readonly copyFor: (locale: string) => CopyText; stop(): void }
  | { readonly ok: false; readonly errors: readonly SsError[] };

export function bootSite(booted: AttachOptions, o: SiteOptions): SiteBoot {
  const prepared = prepareSite(o);
  if (!prepared.ok) return prepared;
  const vault = o.vault ?? createVault();
  const steps = new Set(prepared.graph.steps.map((s) => s.id));
  // The dialog is outside the render root, so it is given the mode's look each time it is asked for (S2).
  const late: { site?: SiteMode } = {}; // set once the shell is up; the ports are built first
  // A confirmation is in the language the visitor reads the screens in (a Hindi visitor is not asked in English); until the shell is up, the site's.
  const copy: CopyText = (key, values) => prepared.copyFor(late.site?.locale() ?? o.siteLocale ?? 'en-IN')(key, values);
  const baseHost = o.dialogHost ?? (() => findDialogHost());
  const dialogHost = (): DialogHost | null => {
    const host = baseHost();
    if (host?.element !== undefined) late.site?.look(host.element);
    if (host !== null) o.onDialog?.();
    return host;
  };
  let ports: RuntimePorts;
  try {
    ports = attachRuntime(booted, { copy, steps, ...o, dialogHost, vault });
  } catch (e) {
    return { ok: false, errors: [{ code: 'CONFIG', detail: e instanceof Error ? e.message : 'attach failed', at: 'boot' }] };
  }
  o.surface.useSpans?.(ports.spans); // the gate's ss.audit span goes on the same trace bus as the ports' (T-442)
  const running = startSiteMode({
    graph: prepared.graph,
    contracts: o.contracts,
    queue: ports.queue,
    spans: ports.spans,
    vault,
    surface: o.surface,
    screens: prepared.screens,
    copyFor: prepared.copyFor,
    numeric: prepared.numeric,
    ...(prepared.spec ? { spec: prepared.spec } : {}),
    ...(o.mode ? { mode: o.mode } : {}),
    ...(o.needs ? { needs: o.needs } : {}),
    ...(o.siteLocale ? { siteLocale: o.siteLocale } : {}),
    ...(o.storeDeps ? { storeDeps: o.storeDeps } : {}),
    ...(o.flowLog ? { flowLog: o.flowLog } : {}),
    ...(o.onFailOpen ? { onFailOpen: o.onFailOpen } : {}),
    ...(o.targets ? { targets: o.targets } : {}),
    ...(o.other ? { other: o.other } : {}),
    ...(o.now ? { now: o.now } : {}),
    ...(o.onVisible ? { onVisible: o.onVisible } : {}),
    ...(prepared.teachBack ? { teachBack: prepared.teachBack } : {}), // SiteFiles.teachBack, else the spec's own entry (S-12c)
    ...(o.onScreen ? { onScreen: o.onScreen } : {}),
    ...(o.onScreenStart ? { onScreenStart: o.onScreenStart } : {}),
    visitorBusy: () => ports.gauge.busy(),
  });
  late.site = running;
  // One note when this language lacks keys and the base wording stands in (F-04): a count is all it could carry, so the span has none (R6).
  if (prepared.tables.missing(running.locale()) > 0) ports.spans.note('ss.fallback', { reason: 'copy_key_missing' });
  return {
    ok: true,
    ports,
    site: running,
    copyFor: prepared.copyFor,
    stop() {
      running.stop();
      prepared.planCache.clear(); // the layouts solved for this visitor's look are not kept past the shell (D-62, T-019)
      vault.clear(); // the guest's name and email leave memory with the shell (privacy.md §7, "Forget me"), not at the next collection
      o.surface.showOriginal(); // the visitor is back on the page as the site made it
      ports.detach();
    },
  };
}
