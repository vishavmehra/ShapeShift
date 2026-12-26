// Public entry of the browser bundle (tools/build-core.mjs): one ES module, no third-party origin.
// A site's glue imports these names; nothing else in core is a supported import.
//   startSite(booted, options)  Site mode: catalog elements, ports, FlowStore and shell. `ok: false`
//                               means nothing was attached and the original page is as it was.
//   createDomSurface(deps)      the Surface startSite draws on: render, audit, commit, taps.
//   SiteBoot.site.setMode(m)    lean | large-simple | one-step: tokens, re-solve, focus on the h1.
//   attachRuntime, createCopyText, createVault   the dialog hand-off alone (decisions D-47, D-76).
//   validators                  the precompiled schema validators (the page CSP has no unsafe-eval).
import { registerCatalog } from './catalog/register.js';
import { ANNOUNCE_MIN_GAP_MS, assertThresholds, DATE_DEFAULT_WINDOW_DAYS } from './config/thresholds.js';

declare const __SS_ALLOW_FAULTS__: boolean | undefined;

// Development boot check (config-and-thresholds section 10J, T-607): a tunable moved out of its range stops the page here, naming the threshold, instead
// of shipping a typo like DWELL_MS 80. It runs only where the build allows ?ss_fault (local and preview, tools/lib/build-env.mjs); in a production
// build the define is false, the branch folds away and assertThresholds and the range table are not in the bundle (tools/test/dev-boot.test.mjs).
if (typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__) assertThresholds();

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
// The four validators the page runs (plan, auditRecord, flowGraph, siteSpec); the full set stays in compile/generated/validators.generated.js for tests and the CLI.
export * as validators from './compile/generated/validators.browser.generated.js';
export { createCopyText } from './ports/dialog-presenters.js';
export type { CopyText } from './ports/dialog-presenters.js';
export type { SiteBoot, SiteOptions } from './shell/boot-site.js';
export { createDomSurface, ScreenRefused } from './shell/dom-surface.js';
export type { DomSurfaceDeps } from './shell/dom-surface.js';
export type { Mode } from './shell/modes.js';
export type { SiteMode } from './shell/site-mode.js';
// Tab restore (F-08): the page hands start a FlowLog over its session storage; core never names storage (S1).
export { storageFlowLog } from './shell/flow-log.js';
export type { FlowLog, KeyStore } from './shell/flow-log.js';
export { registerExtension } from './shell/extensions.js';
export { voiceExtension, commitOfStep } from './shell/ext/voice.js';
export type { VoiceChunk, VoiceChunkOptions, VoiceExtensionOptions } from './shell/ext/voice.js';
export { headExtension } from './shell/ext/head.js';
export type { HeadExtensionOptions } from './shell/ext/head.js';
// "Why this screen": the report for the screen on show (shell/ext/why.ts; start.ts registers its extension).
export { whyExtension, whyReport } from './shell/ext/why.js';
// The ?ss_fault test switch (off in production builds): the glue calls installFaults() once at page start.
export { activeFault, installFaults } from './debug/install-fault.js';
// The shell-layer faults a site's glue puts on its own sandbox (audit_fail, audit_fail_peer); the rest are applied inside the engine's own seams.
export { faultSandbox } from './debug/shell-faults.js';
// The signed audit record of the screen on show (hashes and signature only), for a site's glue that does not want the global.
export { currentAuditRecord } from './debug/audit-record.js';
export { FLAG_DEFAULTS, FLAG_NAMES, resolveFlags, type FlagName, type Flags } from './config/flags.js';
export type { BootContext, ScreenShown, ShellExtension } from './shell/extensions.js';
export { startSite } from './shell/start.js';
export type { StartOptions } from './shell/start.js';
export type { RenderRoot, ScreenIO, ScreenSource, ScreensResult, Surface, Tap } from './shell/surface.js';
export { createDomSandboxPort } from './audit/dom-sandbox.js';
export { loadRecordStore } from './audit/record-store.js';
export type { RecordStore } from './audit/record-store.js';
export { loadShipped } from './shell/shipped-plans.js';
export type { ShippedPlans } from './shell/shipped-plans.js';
export type { DomSandboxDeps } from './audit/dom-sandbox.js';
export { buildCopyTable } from './text/tables.js';
export { buildCopyTables, type CopyTables } from './shell/copy-tables.js';
export { createVault } from './vault/vault.js';
// Steward mode (sites/steward/js/peer-screens.js): a peer's CRUSE answer in the visitor's form (D-132, D-149)
// and the partner window prompt (S-31). A turn screen has no FlowGraph, so the glue runs the compile gate itself.
export { mapPeer, peerBindingContext, choiceReply, choiceValue } from './cruse/index.js';
export { checkPlan } from './compile/check-plan.js';
export { catalogAllowlist } from './compile/catalog-allowlist.js';
export { D34_ROUTE } from './compile/invariants/commitment.js';
export { createDataStore } from './data/store.js';
export { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from './config/thresholds.js';
export { applyTokens, deriveFor, MODE_PLAIN } from './shell/modes.js';
export { createAskGauge } from './ports/ask-guards.js';
export { createTurnPort } from './ports/turn-port.js';
export { installWindowPort, PRESET_PARAM, withPreset } from './ports/window-port.js';
export type { WindowPort, WindowPortOptions } from './ports/window-port.js';
// The visitor control surface (B1): "Personalise this site", onboarding by preview, My settings, Show original,
// Forget me, ?shapeshift=off. One call from a site's glue: installControlSurface(options).
export { installControlSurface } from './onboarding/install.js';
export type { ControlSurface, InstallOptions } from './onboarding/install.js';
export { browserStoreDeps, createProfileStore } from './profile/store.js';
export type { ProfileStore } from './profile/store.js';
export { createWiper } from './controller/wipe.js';
export type { ShapedSite, ShapeShiftController } from './controller/types.js';
// The glue between the Controller and a site's shell: lazy start, same-step look change, release on Forget me (shaped-site.ts).
export { createShapedSite } from './onboarding/shaped-site.js';
export type { RunningShell, ShapedSiteDeps, ShapedSiteHandle } from './onboarding/shaped-site.js';
// Voice and head controls (B4): the page puts the elements outside #ss-root; the head controller is built by the page glue.
export { defineSsVoiceControl, type SsVoiceControl } from './input/controls/ss-voice-control.js';
export { defineSsHeadControl, type SsHeadControl } from './input/controls/ss-head-control.js';
export { createHeadController } from './input/controls/head-controller.js';
