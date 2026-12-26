// Page shell and shared pieces: header, navigation, footer, error summary, fare slip, dialog.
export const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const NAV = [
  { file: "index.html", key: "nav.home" },
  { file: "booking.html", key: "nav.find" },
  { file: "index.html#assistant", key: "nav.assistant" },
];

/** The Help page: the same link in the same place on every page (design-doc 18, 19). */
export const HELP_FILE = "help.html";

/**
 * The header's right-hand group: a slot where SHAPESHIFT mounts "Personalise this site" (contract: the empty
 * element below, found by data-ss-slot), then Help. The slot is empty and takes no room until a component mounts.
 */
function headerTools(ctx, file) {
  const current = file === HELP_FILE ? ' aria-current="page"' : "";
  return `<div class="header-tools"><span class="header-slot" id="ss-header-slot" data-ss-slot="personalise" data-ss-chooser="index.html#shaped"></span><a class="help-link" href="${HELP_FILE}"${current}>${esc(ctx.t("header.help"))}</a></div>`;
}

/**
 * @param ctx   the context from context.js
 * @param page  { file, title, page (data-page), script (name or names of js/ modules), styles (extra css/ files), main (html string) }
 */
const FOOTER = [
  { file: "conformance.html", key: "footer.conformance" },
  { file: "accessibility.html", key: "footer.accessibility" },
  { file: "privacy.html", key: "footer.privacy" },
  { file: "licenses.html", key: "footer.licenses" },
];

/**
 * Every page but the home page also loads the plain "Personalise this site" button (js/shaped-slot.js). The home page loads
 * js/shaped.js instead, which makes the same button and the mode chooser. A same-origin module, no inline script. The evidence
 * pages (conformance, accessibility, licences, privacy: tools/build-conformance.mjs) are static on purpose and load no script.
 */
const SLOT_SCRIPT = "shaped-slot";
const HOME_FILE = "index.html";

export function layout(ctx, { file, title, page, script, styles = [], main }) {
  const site = esc(ctx.name("taxis"));
  const nav = NAV.map(
    ({ file: target, key }) =>
      `<li><a href="${target}"${target === file ? ' aria-current="page"' : ""}>${esc(ctx.t(key))}</a></li>`,
  ).join("");
  const footer = FOOTER.map(
    ({ file: target, key }) =>
      `<li><a href="${target}"${target === file ? ' aria-current="page"' : ""}>${esc(ctx.t(key))}</a></li>`,
  ).join("");
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(ctx.t("title.page", { P1: title, P2: ctx.name("taxis") }))}</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="icon" href="favicon-32.png" type="image/png" sizes="32x32">
<meta property="og:type" content="website">
<meta property="og:title" content="${site}">
<meta property="og:image" content="${ctx.origin}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(ctx.t("meta.og.alt"))}">
<meta name="twitter:card" content="summary_large_image">
${["site", ...styles].map((name) => `<link rel="stylesheet" href="css/${name}.css">`).join("\n")}
</head>
<body data-page="${page}">
<a class="skip" href="#main">${esc(ctx.t("a11y.skip"))}</a>
<header class="site-header">
<div class="wrap bar">
<a class="wordmark" href="index.html">${site}</a>
<nav aria-label="${esc(ctx.t("nav.label"))}"><ul>${nav}</ul></nav>
${headerTools(ctx, file)}
</div>
</header>
<main id="main" class="wrap" tabindex="-1">
<noscript><p class="notice">${esc(ctx.t("noscript"))}</p></noscript>
${main}
</main>
<footer class="site-footer">
<div class="wrap">
<p>${esc(ctx.t("footer.fiction", { P1: ctx.name("taxis") }))}</p>
<nav aria-label="${esc(ctx.t("footer.nav.label"))}"><ul>${footer}</ul></nav>
</div>
</footer>
${[].concat(script ?? [], file === HOME_FILE || FOOTER.some((evidence) => evidence.file === file) ? [] : SLOT_SCRIPT).map((name) => `<script type="module" src="js/${name}.js"></script>\n`).join("")}</body>
</html>
`;
}

/** Hidden until a form fails. js/ui.js fills the list and moves focus here. */
export function errorSummary(ctx, extra = "") {
  return `<section class="error-summary" tabindex="-1" aria-labelledby="error-summary-h" hidden>
<h2 id="error-summary-h">${esc(ctx.t("error.summary.title"))}</h2>
<ul></ul>
${extra}
</section>`;
}

/**
 * The fare as a slip: one table, so a screen reader announces each charge with its amount.
 * With `fare` the figures are written in (the home page example); without it the cells are empty
 * and js/quote.js fills them.
 */
export function slip(ctx, { caption, fare = null, id = "slip" }) {
  const { t, fmt } = ctx;
  const money = (n) => (fare ? esc(fmt.money(n)) : "");
  return `<div class="slip-wrap">
<table class="slip" id="${id}">
<caption>${esc(caption)}</caption>
<thead><tr><th scope="col">${esc(t("slip.col.charge"))}</th><th scope="col" class="num">${esc(t("slip.col.amount"))}</th></tr></thead>
<tbody>
<tr><th scope="row">${esc(t("slip.base"))}</th><td class="num" id="${id}-base">${money(fare?.baseFare)}</td></tr>
<tr><th scope="row" id="${id}-distance-label">${fare ? esc(t("slip.distance", { N1: fare.distanceKm, N2: fmt.money(fare.perKm) })) : ""}</th><td class="num" id="${id}-distance">${money(fare?.distanceFare)}</td></tr>
</tbody>
<tfoot><tr><th scope="row">${esc(t("slip.total"))}</th><td class="num" id="${id}-total">${money(fare?.total)}</td></tr></tfoot>
</table>
</div>`;
}

/** A native modal dialog. Its two buttons close the form with their value, and js/ask.js reads it. */
export function confirmDialog(ctx, { title, yes, no }) {
  return `<dialog id="confirm" aria-labelledby="confirm-h">
<form method="dialog">
<h2 id="confirm-h" tabindex="-1">${esc(title)}</h2>
<p id="confirm-body"></p>
<div class="actions">
<button class="btn btn-secondary" value="no">${esc(no)}</button>
<button class="btn" value="yes">${esc(yes)}</button>
</div>
</form>
</dialog>`;
}

/** A label, optional hint and a control. `control` is the input or select markup with its id. */
export function field(ctx, { id, label, hint = "", control }) {
  const hintHtml = hint ? `\n<p class="hint" id="${id}-hint">${esc(hint)}</p>` : "";
  return `<div class="field">
<label for="${id}">${esc(label)}</label>${hintHtml}
${control}
</div>`;
}
