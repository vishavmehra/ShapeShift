// Starts SHAPESHIFT's Site mode on the hotel's home page (decisions D-47, D-76, D-91, G6).
// It gathers what startSite wants from the site's own files and the engine bundle, builds the
// Surface and the audit frame, and hands the runtime's `booted` over. It decides nothing: the flow
// is shapeshift-flows.json, the words are the copy tables, every screen is rendered from the
// catalog, audited in the hidden frame and only then shown (R2, R4). Any file that does not load
// or validate returns { ok: false } and the original page stays as it is.
import { reviewDetails } from "./assistant-review.js";
import { frontPrompt } from "./prompt-label.js";
import { currencyOf, contractList, reviewBasisFor } from "./shaped-basis.js";
import { mergedCopyFile } from "./shapeshift-glue.js";
import { trackTurns } from "./turn-tracker.js";
import { gate, handOffTo, pageOrigin } from "./write-gate.js";

/** Files beside the pages. The engine's two data files are copied there by tools/sites-build.mjs. */
export const FILES = {
  flows: "shapeshift-flows.json",
  spec: "shapeshift-spec.json",
  /** Generated beside the pages: the front agent's prompt label for the `ss.turn` span (T-645). Read apart from the files above: a missing one is no label, not a failed start. */
  promptVersions: "prompt-versions.json",
  coreCopy: "shapeshift/en.json",
  /** Other languages sit beside English: `shapeshift/<language>.json` (the engine's) and `copy/<language>.json` (the site's). */
  languageCore: (language) => `shapeshift/${language}.json`,
  languageSite: (language) => `copy/${language}.json`,
  /** The languages the site ships besides English. Their tables load with every start, so a visitor who picks one in "My settings" sees the page redraw in it with every answer kept. */
  otherLanguages: ["hi"],
  catalogSchema: "shapeshift/catalog.schema.json",
  axe: "shapeshift/audit-axe.js",
  bundle: "shapeshift/shapeshift.js",
  /** The voice and head chunks load on the first tap on their controls, never at page load (D-26, D-154). */
  voiceChunk: "shapeshift/shapeshift-voice.js",
  headChunk: "shapeshift/shapeshift-head.js",
  styles: "shapeshift/shapeshift.css",
  /** The page's own stylesheet: the audit frame loads it too, so it is laid out as the visitor's page is (D-122). */
  siteStyles: "css/site.css",
  /** The signed audit records `shapeshift sign` writes, in `attest/` (audit/record-store.ts). */
  records: "records.json",
};

const fail = (detail) => ({ ok: false, errors: [{ code: "CONFIG", detail, at: "site.shaped" }] });

const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;
/** The language the visitor chose in the control surface (profile need `language.read`), or null. Anything that is not a locale is ignored. */
export function localeFromNeeds(needs) {
  const value = needs?.["language.read"]?.value;
  return typeof value === "string" && LOCALE.test(value) ? value : null;
}

/**
 * @param core    the engine bundle's exports (shapeshift/shapeshift.js)
 * @param booted  what the runtime's boot() resolved with
 * @param site    what loadSite() builds
 * @param mode    "lean" | "large-simple" | "one-step"
 * @param root    `<main id="ss-root" hidden>`, where screens go
 * @param original the page's own `<main>`
 * @param onFailOpen called with the rule names when a screen cannot be shown (the original page is back by then)
 * @param vault   the shell's vault, made by the glue so "Forget me" can empty the same one (the guest's name and email stay in it only until the shell stops)
 * @param needs   the visitor's measured needs from their saved profile (the control surface passes them); none for the chooser's plain modes
 * @param locale  the visitor's locale, for example "hi-IN". Default: the profile's own choice (need `language.read`), else the site's. The languages in FILES.otherLanguages load their two tables when they exist (none: English)
 * @param base    URL the file names resolve against (the site's folder)
 * @param getJson (url) => Promise<object>; defaults to fetch
 * @return the SiteBoot (`ok`, `ports`, `site`, `stop()`) plus `showOriginal()`, or { ok: false, errors }
 */
/** Where a reloaded tab finds its flow again (F-08). The key starts with "ss.", so Forget me wipes it; the log holds no personal value. */
const FLOW_LOG_KEY = "ss.flow.hotel";

/** The tab's session storage, or null where the browser refuses it (a blocked-storage setting throws on the access). */
function tabStorageOf(doc) {
  try {
    return doc.defaultView?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export async function startShaped({ core, booted, site, mode, root, original, onFailOpen, needs, vault, locale = localeFromNeeds(needs) ?? site.hotel.locale, doc = document, base = new URL("../", import.meta.url), getJson, tabStorage = tabStorageOf(doc) }) {
  const url = (name) => new URL(name, base).href;
  // ?ss_fault=<id>: a test switch, only in a local or preview build (the bundle folds it away in production, AC-06). Fetch-layer faults wrap fetch here; engine_throw below.
  // VERIFY IN SHAPESHIFT-BUNDLE: installFaults/activeFault are exported (debug/install-fault.ts); a bundle without them skips the switch
  const fault = core.installFaults?.() ?? null;
  const read = getJson ?? (async (href) => {
    const response = await fetch(href, { credentials: "same-origin" });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {}); // an unread body keeps the request open until the page is collected, so the page never reaches network idle
      throw new Error(`could not load ${href}`);
    }
    return response.json();
  });
  const promptLabel = frontPrompt(read, url(FILES.promptVersions)); // starts now, with the other reads; never rejects
  const sandbox = core.createDomSandboxPort({ host: doc, axeUrl: url(FILES.axe), catalogUrl: url(FILES.bundle), stylesheets: [url(FILES.siteStyles), url(FILES.styles)] });
  // ?ss_fault=audit_fail: this site's own screens fail their live audit. A local or preview build only; an identity function in production (debug/shell-faults.ts).
  // VERIFY IN SHAPESHIFT-BUNDLE: faultSandbox(sandbox, scope) is exported (src/index.ts); a bundle without it skips the fault. It goes first so the logging wrapper below sees its answer.
  core.faultSandbox?.(sandbox, "site");
  // The audit frame (NEW-12): loading the engine and axe into it is most of an audit's cost. A signed record skips the live audit (audit/gate.ts), so a site that ships records
  // builds the frame only after its first screen is up, as the fallback for a plan with no record; a site that ships none audits every screen live, so the frame is built now,
  // while the data files load (PF-01). A refused or stopped start drops it and never builds it again.
  let live = true;
  let warmed = false;
  const warm = () => {
    if (!live || warmed) return;
    warmed = true;
    void sandbox.warm?.({ lang: locale, dir: "ltr", viewport: { width: doc.defaultView?.innerWidth ?? 1024, height: doc.defaultView?.innerHeight ?? 768 } });
  };
  const attestReads = {};
  const readAttest = (name) => (attestReads[name] ??= Promise.resolve().then(() => read(url("attest/" + name)))); // read once: the probe below and the record store share it
  const decided = readAttest(FILES.records).then(() => undefined, warm); // no records.json: every screen is audited live, so build the frame now
  const whenWarm = sandbox.whenWarm?.bind(sandbox);
  if (whenWarm) sandbox.whenWarm = async () => (await decided, whenWarm()); // an audit waits for that decision, so it never opens a frame of its own just before the warm one starts
  const refuse = (result) => ((live = false), sandbox.dispose?.(), result);
  let files;
  try {
    const [flows, spec, coreCopy, catalogSchema] = await Promise.all(
      [FILES.flows, FILES.spec, FILES.coreCopy, FILES.catalogSchema].map((name) => read(url(name))),
    );
    files = { flows, spec, coreCopy, catalogSchema };
  } catch {
    return refuse(fail("a data file did not load"));
  }
  const contracts = contractList(site.backend.contracts);
  let copyFile;
  try {
    copyFile = mergedCopyFile(files.coreCopy, site.copyFile);
  } catch (error) {
    return refuse(fail(error instanceof Error ? error.message : "copy files clash"));
  }
  // Other languages: each one's two tables, merged like English's. A missing file means no such language (English stands); it never fails the boot.
  // The visitor's own language and every language the site ships load together, so a language chosen later needs no second start.
  const language = locale.split("-")[0].toLowerCase();
  const loadLanguage = async (name) => {
    try {
      const [coreOther, siteOther] = await Promise.all([read(url(FILES.languageCore(name))), read(url(FILES.languageSite(name)))]);
      return [name, mergedCopyFile(coreOther, siteOther)];
    } catch {
      return null;
    }
  };
  const wanted = [...new Set([language, ...FILES.otherLanguages])].filter((name) => name !== "en");
  let copyFiles = Object.fromEntries((await Promise.all(wanted.map(loadLanguage))).filter((entry) => entry !== null));
  // The surface draws with the same tables startSite checks (D-92: a key for a write says it is never model text).
  const effects = new Map(contracts.map((c) => [c.name, c.effect]));
  let built = core.buildCopyTables(copyFile, copyFiles, { effects });
  if (!built.ok && language === "en" && Object.keys(copyFiles).length > 0) {
    // A table the visitor did not ask for must not stop English: leave the languages out and say which rules refused them (names only, R6).
    console.warn("Other languages left out:", built.errors.map((e) => `${e.code} ${e.at}`).join("; "));
    copyFiles = {};
    built = core.buildCopyTables(copyFile, copyFiles, { effects });
  }
  if (!built.ok) return refuse({ ok: false, errors: built.errors });
  // axe's verdict is reduced to booleans before the gate sees it, so name the failed rules here (ids and selectors only), and the sizes the analytic checks judge (numbers only; console.debug).
  const facts = sandbox.facts.bind(sandbox);
  sandbox.facts = (frame) => {
    const f = facts(frame);
    const sizes = f.controls.map((c) => `${Math.round(c.width)}x${Math.round(c.height)}${c.name.trim() === "" ? "(no name)" : ""}`);
    console.debug(`Audit facts: ${sizes.length} controls [${sizes.join(" ")}], headings [${f.headings.join(",")}], live regions ${f.liveRegions}, positive tabindex ${f.positiveTabIndex}`);
    return f;
  };
  const runAxe = sandbox.runAxe.bind(sandbox);
  sandbox.runAxe = async (frame) => {
    const results = await runAxe(frame);
    const found = results?.violations ?? [];
    if (found.length > 0) console.warn("Audit found:", found.map((v) => `${v.id} x${v.nodes?.length ?? 0} ${v.nodes?.[0]?.target ?? ""}`).join("; "));
    return results;
  };
  // The signed audit records `shapeshift sign` writes (attest/records.json, attest/public-key.json). A site that ships none gets
  // null (the 404 is the answer), and every screen is audited live as before (D-77).
  const records = await core.loadRecordStore({ readJson: readAttest, catalogSchema: files.catalogSchema });
  // The searched layouts the site ships (attest/build.json and plans.json; B14 T-664). A site with none, or files built for another catalog, gets null and solves live. Dormant until the attest files are rebuilt at release.
  // VERIFY IN SHAPESHIFT-BUNDLE: loadShipped({ readJson, catalogSchema }) is exported (src/index.ts) and startSite passes `shipped` through SiteFiles (shell/prepare.ts); an older bundle has no loadShipped, so the guard
  const shipped = core.loadShipped ? await core.loadShipped({ readJson: readAttest, catalogSchema: files.catalogSchema }) : null;
  const surface = core.createDomSurface({
    doc,
    root,
    original,
    copy: built.for(site.hotel.locale),
    copyFor: built.for,
    glossary: site.glossary,
    currencyOf: currencyOf(contracts, site.hotel.currency),
    sandbox,
    records,
  });
  // The shell reports a refused screen by its error name only. Say which rules refused it (rule names and
  // paths, never content, R6) so a site owner can see why the page fell back to the original.
  const show = surface.show.bind(surface);
  surface.show = async (plan, io) => {
    try {
      if (fault === "engine_throw") throw new Error("simulated: the engine threw");
      await show(plan, io);
      setTimeout(warm, 0); // the first screen is up: a site that ships records builds its fallback frame now
    } catch (error) {
      const faults = error?.errors;
      if (Array.isArray(faults)) console.warn("Screen refused:", faults.map((f) => `${f.code} ${f.at}: ${f.detail}`).join("; "));
      throw error;
    }
  };
  // Talk and head controls: offered, never started. The chunks are fetched on the first tap; the camera and microphone are asked for only after the visitor's second tap (D-151). Registered per start and removed in stop().
  // VERIFY IN SHAPESHIFT-BUNDLE: voiceExtension({ load }) and headExtension({ load }) are exported and the registry has no replay (scratchpad/integration/b4/register.txt)
  const unregisterInputs = [
    core.registerExtension(core.voiceExtension({ load: () => import(url(FILES.voiceChunk)) })),
    core.registerExtension(core.headExtension({ load: () => import(url(FILES.headChunk)) })),
    // "Why this screen" reads the screen on show (core.whyReport). The shell may register the same object as a built-in; the registry is a Set, so it is held once.
    // VERIFY IN SHAPESHIFT-BUNDLE: whyExtension and whyReport are exported (src/index.ts); onScreen carries the plan, never the page's values
    ...(core.whyExtension ? [core.registerExtension(core.whyExtension)] : []),
  ];
  const dropInputs = () => unregisterInputs.forEach((unregister) => unregister());
  // VERIFY IN SHAPESHIFT-BUNDLE: startSite(booted, options) -> { ok, ports, site, stop } | { ok: false, errors } (shell/start.ts, tests/e2e/gate.spec.ts)
  // B-078: the runtime's own chat starts turns the engine cannot see; its "run" spans say when one is live, so a dialog that outlives its turn is declined as stale.
  const turns = booted.trace ? trackTurns(booted.trace) : null;
  const prompt = await promptLabel;
  const boot = core.startSite(booted, {
    root,
    // VERIFY IN SHAPESHIFT-BUNDLE: startSite forwards `prompt` to the ports boot (SiteOptions extends PortOptions; boot.ts gives the label to the ss.turn span and the turn port); an older bundle ignores it
    ...(prompt === undefined ? {} : { prompt }),
    flows: files.flows,
    validateGraph: core.validators.flowGraph,
    contracts,
    spec: files.spec,
    validateSpec: core.validators.siteSpec,
    copyFile,
    copyFiles,
    glossary: site.glossary,
    catalogSchema: files.catalogSchema,
    validatePlan: core.validators.plan,
    review: reviewBasisFor(contracts, site.backend.contracts),
    surface,
    shipped,
    ...(vault ? { vault } : {}),
    mode,
    siteLocale: locale,
    // VERIFY IN SHAPESHIFT-BUNDLE: startSite takes `needs` (shell/boot-site.ts passes it to deriveFor); `setMode(mode, needs)` is the ports agent's, until it lands a changed language or button size shows only after a new start
    ...(needs && Object.keys(needs).length > 0 ? { needs } : {}),
    // The runtime's own chat box starts turns the engine cannot see (D-79). VERIFY IN SHAPESHIFT-BUNDLE: untrackedTurns may be a function read at each confirm (ports/port-options.ts); an older bundle reads a function as "not true", so the guard would stay on and decline every chat confirm, which is why the bundle and this file ship together. With no trace bus, any confirm is asked.
    untrackedTurns: turns === null ? true : () => turns.inFlight(),
    // VERIFY IN SHAPESHIFT-BUNDLE: storageFlowLog is exported (shell/flow-log.ts); startSite takes `flowLog`. A bundle without it, or a tab without storage, starts every load fresh.
    ...(tabStorage && core.storageFlowLog ? { flowLog: core.storageFlowLog(tabStorage, FLOW_LOG_KEY) } : {}),
    // D-158: the Concierge has no write tools, so a write that did not come from the booking steps is a button a model proposed: declined, never asked.
    declineModelWrites: true,
    // The Concierge checks a price against this currency and links the data to the hotel's own rooms and prices page.
    conciergeSite: { currency: site.hotel.currency, dataHref: "rooms.html" },
    reviewDetails: (item) => reviewDetails(site, item),
    onConfirmed: gate.approved,
    pageOrigin,
    ...(onFailOpen ? { onFailOpen } : {}),
  });
  if (!boot.ok) return turns?.stop(), dropInputs(), refuse(boot);
  const handBack = handOffTo(boot.ports); // a model-tool write asks through SHAPESHIFT's dialog too: one dialog (D-47)
  return {
    ...boot,
    /** The original page back, focus on its h1 (the control surface's "Show original"). */
    showOriginal: () => surface.showOriginal(),
    stop() {
      handBack();
      boot.stop();
      turns?.stop();
      dropInputs();
      live = false;
      sandbox.dispose?.(); // the page is the original again: no hidden frame stays behind
    },
  };
}
