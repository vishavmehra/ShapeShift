// The hotel's half of the SHAPESHIFT hand-off (decisions D-47 one dialog per write, D-76 origin-aware confirms).
// Loaded only by js/shaped-start.js, which js/shaped.js runs when the visitor picks a mode on the home page.
// Until then nothing changes, and the site's own dialog asks about every write.
//
// What it does, once a page loads the bundle and the runtime has booted:
//   1. attachRuntime(booted, ...) puts SHAPESHIFT's dialog on the runtime's confirm. The dialog's words are
//      the engine's generic ones plus this site's `confirm.<action>.*` keys (copy/en.json), looked up with no
//      values; its lines come from reviewDetails below (the prices and times the site formats).
//   2. `onConfirmed: gate.approved` records what the visitor accepted, so the action's own check does not ask
//      again (js/write-gate.js). Only items from this page's origin are recorded (D-76).
//   3. handOffTo(ports) points the site's gate at SHAPESHIFT's dialog for a write the runtime did not confirm
//      (a model-tool write), so that is one dialog too.
import { reviewDetails } from "./assistant-review.js";
import { trackTurns } from "./turn-tracker.js";
import { gate, handOffTo, ledger, pageOrigin } from "./write-gate.js";

/**
 * The engine's copy table and the site's as one (VERIFY IN SHAPESHIFT-BUNDLE: createCopyText takes one merged
 * table, ports/dialog-presenters.ts). A key in both is an error, not an override: the site must not change
 * the words of an engine dialog by accident. The error names the key, never its text.
 * @param coreFile  packages/core/src/copy/en.json as shipped with the bundle
 * @param siteFile  copy/en.json
 */
export function mergedCopyTable(coreFile, siteFile) {
  const { meta, ...entries } = mergedCopyFile(coreFile, siteFile);
  return { meta, entries: new Map(Object.entries(entries)) };
}

/** The same merge as one copy FILE (meta and keys), the shape startSite and buildCopyTable take. */
export function mergedCopyFile(coreFile, siteFile) {
  const { meta, ...own } = siteFile;
  const { meta: _engine, ...engine } = coreFile;
  const clash = Object.keys(own).filter((key) => key in engine);
  if (clash.length > 0) throw new Error(`copy key defined by the site and the engine: ${clash.join(", ")}`);
  return { meta, ...engine, ...own };
}

/**
 * @param booted   what the runtime's boot() resolved with ({ engine, trace, actions })
 * @param core     the bundle's exports: { attachRuntime, createCopyText }
 * @param site     what loadSite() builds
 * @param coreCopy the engine's copy table file
 * @param extra    other attachRuntime options (vault, steps, dialogHost). They cannot replace the site's own
 *                 parts: the copy, the review lines, the approval hand-off and the page origin.
 * @return {ports, disconnect}; disconnect() gives the site's dialog and the runtime's own handlers back
 * @throws when the engine lacks a seam the ports need (the caller then keeps the site's own dialog)
 */
export function connectShapeshift({ booted, core, site, coreCopy, extra = {} }) {
  // VERIFY IN SHAPESHIFT-BUNDLE: createCopyText(table, glossary, locale) -> (key, values?) => text | undefined (ports/dialog-presenters.ts)
  const copy = core.createCopyText(mergedCopyTable(coreCopy, site.copyFile), site.glossary, site.hotel.locale);
  // VERIFY IN SHAPESHIFT-BUNDLE: attachRuntime(booted, { copy, reviewDetails, onConfirmed, pageOrigin, untrackedTurns }) -> ports with detach() and, with our dialog installed, confirmWrite (boot.ts, port-options.ts)
  // The runtime's own chat box starts turns the engine cannot see (D-79): read them from the trace bus (B-078), so a write
  // dialog with no turn in flight is declined as stale. With no trace to read, any confirm is asked (the old, safer-to-ask default).
  const turns = booted.trace ? trackTurns(booted.trace) : null;
  const ports = core.attachRuntime(booted, {
    get untrackedTurns() {
      return turns === null || turns.inFlight();
    },
    // D-158: the Concierge has no write tools, so a write that did not come from the booking steps is a button a model proposed: declined, never asked.
    declineModelWrites: true,
    ...extra,
    copy,
    reviewDetails: (item) => reviewDetails(site, item),
    onConfirmed: gate.approved,
    pageOrigin,
  });
  const handBack = handOffTo(ports);
  return {
    ports,
    disconnect() {
      handBack(); // the site's own dialog again, and no approval left behind
      ports.detach(); // the runtime's own handlers again
      turns?.stop();
      ledger.clear();
    },
  };
}
