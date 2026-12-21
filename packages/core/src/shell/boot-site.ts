// Site mode entry: the ports (boot.ts), then the shell on them. Any failure (a bad FlowGraph or copy
// file, a runtime without a seam) returns `ok: false` with nothing attached, so the original page
// stays as it is (technical-doc §7.7).
import { attachRuntime } from '../boot';
import type { PortOptions, RuntimePorts } from '../ports/port-options';
import type { SsError } from '../types';
import type { AttachOptions } from '../types/public-api';
import { createVault } from '../vault/vault';
import { prepareSite, type SiteFiles } from './prepare';
import { startSiteMode, type SiteMode, type SiteModeDeps } from './site-mode';

export type SiteOptions = PortOptions &
  SiteFiles &
  Pick<SiteModeDeps, 'surface' | 'mode' | 'needs' | 'siteLocale' | 'storeDeps' | 'onFailOpen'>;

export type SiteBoot =
  | { readonly ok: true; readonly ports: RuntimePorts; readonly site: SiteMode; stop(): void }
  | { readonly ok: false; readonly errors: readonly SsError[] };

export function bootSite(booted: AttachOptions, o: SiteOptions): SiteBoot {
  const prepared = prepareSite(o);
  if (!prepared.ok) return prepared;
  const vault = o.vault ?? createVault();
  const steps = new Set(prepared.graph.steps.map((s) => s.id));
  // Dialogs use the site's locale; the mode's locale only changes the screens.
  const copy = prepared.copyFor(o.siteLocale ?? 'en-IN');
  let ports: RuntimePorts;
  try {
    ports = attachRuntime(booted, { copy, steps, ...o, vault });
  } catch (e) {
    return { ok: false, errors: [{ code: 'CONFIG', detail: e instanceof Error ? e.message : 'attach failed', at: 'boot' }] };
  }
  const site = startSiteMode({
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
    ...(o.onFailOpen ? { onFailOpen: o.onFailOpen } : {}),
  });
  return {
    ok: true,
    ports,
    site,
    stop() {
      site.stop();
      o.surface.showOriginal(); // the visitor is back on the page as the site made it
      ports.detach();
    },
  };
}
