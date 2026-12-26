// Loads SHAPESHIFT's engine for the "From <site>" screen (decisions D-132, D-149) and builds what draws one:
// the catalog, the copy table, the audit frame and the Surface. It loads nothing until it is called, and any file
// that does not load or build gives { ok: false }: the chat then shows the answer as the runtime always did.
// Nothing here calls a model (R2) or fetches from another origin (the bundle, its styles, axe and the two data
// files are this site's own, copied by tools/sites-build.mjs).

/** Files beside the pages. The engine's data files are copied there by tools/sites-build.mjs. */
export const FILES = {
  coreCopy: "shapeshift/en.json",
  catalogSchema: "shapeshift/catalog.schema.json",
  axe: "shapeshift/audit-axe.js",
  bundle: "shapeshift/shapeshift.js",
  styles: "shapeshift/shapeshift.css",
  /** The page's own stylesheet: the audit frame loads it too, so it is laid out as the visitor's page is (D-122). */
  siteStyles: "css/site.css",
};

const fail = (detail) => ({ ok: false, detail });

export const getJson = async (href) => {
  const response = await fetch(href, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`could not load ${href}`);
  return response.json();
};

/** Resolves when the stylesheet has loaded, or rejects when it did not: a screen is never shown unstyled. */
export function addStyles(doc, href) {
  return new Promise((resolve, reject) => {
    if (doc.head.querySelector(`link[href="${href}"]`)) return resolve();
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => reject(new Error("engine stylesheet failed")), { once: true });
    doc.head.append(link);
  });
}

/**
 * @param site   what loadSite() builds
 * @param doc    the page
 * @param root   `#peer-screen`, where screens go
 * @param base   URL the file names resolve against (the site's folder)
 * @param load   (href) => Promise<module>; the engine bundle. Default: a dynamic import.
 * @param read   (href) => Promise<object>; default: fetch
 * @returns { ok: true, core, table, copy, surface, allow, version } or { ok: false, detail }
 */
export async function loadEngine({ site, doc, root, base = new URL("../", import.meta.url), load = (href) => import(href), read = getJson }) {
  const url = (name) => new URL(name, base).href;
  let core;
  let coreCopy;
  let catalogSchema;
  try {
    // VERIFY IN SHAPESHIFT-BUNDLE: the names this site's glue uses are exported by packages/core/src/index.ts (Steward block); proven by tests/e2e/steward.spec.ts
    [core, coreCopy, catalogSchema] = await Promise.all([load(url(FILES.bundle)), read(url(FILES.coreCopy)), read(url(FILES.catalogSchema))]);
    await addStyles(doc, url(FILES.styles));
  } catch {
    return fail("the engine did not load");
  }
  // The catalog is defined in this window too: the screen is mounted here after the audit frame has seen it.
  core.registerCatalog({ announceMinGapMs: core.ANNOUNCE_MIN_GAP_MS, dateDefaultWindowDays: core.DATE_DEFAULT_WINDOW_DAYS });
  const built = core.buildCopyTable(coreCopy);
  if (!built.ok) return fail("the engine's copy table did not build");
  const version = catalogSchema?.$defs?.catalogVersion?.const;
  if (typeof version !== "string") return fail("the catalog schema names no version");
  let surface;
  try {
    const sandbox = core.createDomSandboxPort({
      host: doc,
      axeUrl: url(FILES.axe),
      catalogUrl: url(FILES.bundle),
      stylesheets: [url(FILES.siteStyles), url(FILES.styles)],
    });
    // ?ss_fault=audit_fail_peer: a peer screen fails its live audit (flow.md S-30: it is shown as plain text blocks). A local or preview build only; an identity in production.
    // VERIFY IN SHAPESHIFT-BUNDLE: installFaults and faultSandbox are exported (src/index.ts); a bundle without them skips the switch
    core.installFaults?.();
    core.faultSandbox?.(sandbox, "peer");
    surface = core.createDomSurface({
      doc,
      root,
      // The page's own content stays visible: the surface hides this stand-in when a screen commits.
      original: doc.createElement("main"),
      copy: built.table,
      glossary: site.glossary,
      // A peer screen has no price field, so no currency is ever looked up.
      currencyOf: () => undefined,
      sandbox,
      // No signed record exists for a peer's words: every screen is audited live (I5, D-77).
      records: null,
    });
  } catch {
    return fail("the audit frame could not be built");
  }
  return {
    ok: true,
    core,
    table: built.table,
    copy: core.createCopyText(built.table, site.glossary, site.settings.locale),
    surface,
    allow: core.catalogAllowlist(catalogSchema),
    version,
  };
}
