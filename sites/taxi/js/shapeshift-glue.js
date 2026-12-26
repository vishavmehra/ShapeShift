// The taxi's half of the SHAPESHIFT hand-off that is only data: the engine's copy file and the site's as one.
// Loaded by js/shaped-start.js, which js/shaped.js runs when the visitor picks a mode on the home page.

/**
 * The engine's copy file and the site's as one FILE (meta and keys), the shape startSite and buildCopyTables take.
 * A key in both is an error, not an override: the site must not change the words of an engine dialog by accident.
 * The error names the key, never its text.
 * @param coreFile  packages/core/src/copy/en.json as shipped with the bundle (shapeshift/en.json)
 * @param siteFile  copy/en.json
 */
export function mergedCopyFile(coreFile, siteFile) {
  const { meta, ...own } = siteFile;
  const { meta: _engine, ...engine } = coreFile;
  const clash = Object.keys(own).filter((key) => key in engine);
  if (clash.length > 0) throw new Error(`copy key defined by the site and the engine: ${clash.join(", ")}`);
  return { meta, ...engine, ...own };
}
