// Public entry of the browser bundle (tools/build-core.mjs): one ES module, no third-party origin.
// A site's glue imports these names; nothing else in core is a supported import.
//   startSite(booted, options)  Site mode: catalog elements, ports, FlowStore and shell. `ok: false`
//                               means nothing was attached and the original page is as it was.
//   createDomSurface(deps)      the Surface startSite draws on: render, audit, commit, taps.
//   SiteBoot.site.setMode(m)    lean | large-simple | one-step: tokens, re-solve, focus on the h1.
//   attachRuntime, createCopyText, createVault   the dialog hand-off alone (decisions D-47, D-76).
//   validators                  the precompiled schema validators (the page CSP has no unsafe-eval).
import { registerCatalog } from './catalog/register.js';
import { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from './config/thresholds.js';

// The live audit loads this same file into its hidden frame, where the catalog must be defined in
// the frame's own window. The frame's setup sets the flag first (audit/dom-sandbox.ts).
if ((globalThis as { __ssAuditFrame?: unknown }).__ssAuditFrame === true) {
  registerCatalog({
    announceMinGapMs: ANNOUNCE_MIN_GAP_MS,
    dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS,
  });
}

export * from './types/index.js';
export { attachRuntime } from './boot.js';
export type { PortOptions, RuntimePorts } from './boot.js';
export { registerCatalog } from './catalog/register.js';
export * as validators from './compile/generated/validators.generated.js';
export { createCopyText } from './ports/dialog-presenters.js';
export type { CopyText } from './ports/dialog-presenters.js';
export type { SiteBoot, SiteOptions } from './shell/boot-site.js';
export { createDomSurface, ScreenRefused } from './shell/dom-surface.js';
export type { DomSurfaceDeps } from './shell/dom-surface.js';
export type { Mode } from './shell/modes.js';
export type { SiteMode } from './shell/site-mode.js';
export { startSite } from './shell/start.js';
export type { StartOptions } from './shell/start.js';
export type { RenderRoot, ScreenIO, ScreenSource, ScreensResult, Surface, Tap } from './shell/surface.js';
export { createDomSandboxPort } from './audit/dom-sandbox.js';
export type { DomSandboxDeps } from './audit/dom-sandbox.js';
export { buildCopyTable } from './text/tables.js';
export { createVault } from './vault/vault.js';
