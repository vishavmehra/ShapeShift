// Page shell shared by both pages: skip link, header, navigation, footer.
export const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const NAV = [
  { file: "index.html", key: "nav.home" },
  { file: "index.html#prefs", key: "nav.settings" },
  { file: "index.html#sites", key: "nav.sites" },
  { file: "privacy.html", key: "nav.privacy" },
  { file: "index.html#assistant", key: "nav.assistant" },
];

/** B8's public pages (conformance, accessibility, licences) live on the hotel's origin (D-134 production origin; the dev server swaps it). */
function evidence(ctx) {
  const hotel = ctx.sites.find((site) => site.id === "hotel");
  if (!hotel) return "";
  const link = (file, key) => `<li><a href="${esc(hotel.origin)}/${file}">${esc(ctx.t(key))}</a></li>`;
  return `<p id="evidence-lead">${esc(ctx.t("footer.evidence.lead", { P1: ctx.name(hotel.nameId) }))}</p>
<ul class="evidence" aria-labelledby="evidence-lead">${link("conformance.html", "footer.evidence.conformance")}${link("accessibility.html", "footer.evidence.accessibility")}${link("licenses.html", "footer.evidence.licenses")}</ul>`;
}

/**
 * @param ctx   the context from context.js
 * @param page  { file, title, page (data-page), script (name or names of js/ modules), styles (extra css/ files), main (html string),
 *               strip (true on a page whose script mounts the visitor control strip, js/profile-strip.js: it gets the header slot) }
 */
export function layout(ctx, { file, title, page, script, styles = [], strip = false, main }) {
  const site = esc(ctx.name("steward"));
  const nav = NAV.map(
    ({ file: target, key }) =>
      `<li><a href="${target}"${target === file ? ' aria-current="page"' : ""}>${esc(ctx.t(key))}</a></li>`,
  ).join("");
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(ctx.t("title.page", { P1: title, P2: ctx.name("steward") }))}</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
${["site", ...styles].map((name) => `<link rel="stylesheet" href="css/${name}.css">`).join("\n")}
</head>
<body data-page="${page}">
<a class="skip" href="#main">${esc(ctx.t("a11y.skip"))}</a>
<header class="site-header">
<div class="wrap bar">
<a class="wordmark" href="index.html">${site}</a>
<nav aria-label="${esc(ctx.t("nav.label"))}"><ul>${nav}</ul></nav>
${strip ? '<span class="header-slot" id="ss-header-slot" data-ss-slot="personalise"></span>\n' : ""}</div>
</header>
<main id="main" class="wrap" tabindex="-1">
<noscript><p class="notice">${esc(ctx.t("noscript"))}</p></noscript>
${main}
</main>
<footer class="site-footer">
<div class="wrap">
<p>${esc(ctx.t("footer.fiction", { P1: ctx.name("steward") }))}</p>
${evidence(ctx)}
</div>
</footer>
${[].concat(script ?? []).map((name) => `<script type="module" src="js/${name}.js"></script>\n`).join("")}</body>
</html>
`;
}
