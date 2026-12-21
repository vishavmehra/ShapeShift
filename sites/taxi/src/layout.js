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

/**
 * @param ctx   the context from context.js
 * @param page  { file, title, page (data-page), script (name or names of js/ modules), styles (extra css/ files), main (html string) }
 */
export function layout(ctx, { file, title, page, script, styles = [], main }) {
  const site = esc(ctx.name("taxis"));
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
<title>${esc(ctx.t("title.page", { P1: title, P2: ctx.name("taxis") }))}</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
${["site", ...styles].map((name) => `<link rel="stylesheet" href="css/${name}.css">`).join("\n")}
</head>
<body data-page="${page}">
<a class="skip" href="#main">${esc(ctx.t("a11y.skip"))}</a>
<header class="site-header">
<div class="wrap bar">
<a class="wordmark" href="index.html">${site}</a>
<nav aria-label="${esc(ctx.t("nav.label"))}"><ul>${nav}</ul></nav>
</div>
</header>
<main id="main" class="wrap" tabindex="-1">
<noscript><p class="notice">${esc(ctx.t("noscript"))}</p></noscript>
${main}
</main>
<footer class="site-footer">
<div class="wrap"><p>${esc(ctx.t("footer.fiction", { P1: ctx.name("taxis") }))}</p></div>
</footer>
${[].concat(script ?? []).map((name) => `<script type="module" src="js/${name}.js"></script>\n`).join("")}</body>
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
