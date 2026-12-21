// Page shell and shared pieces: header, navigation, footer, stay form, error summary.
export const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const NAV = [
  { file: "index.html", key: "nav.home" },
  { file: "rooms.html", key: "nav.rooms" },
  { file: "find-booking.html", key: "nav.find" },
  { file: "index.html#assistant", key: "nav.assistant" },
];

/**
 * @param ctx   the context from context.js
 * @param page  { file, title, page (data-page), script (name or names of js/ modules), styles (extra css/ files), main (html string) }
 */
export function layout(ctx, { file, title, page, script, styles = [], main }) {
  const hotel = esc(ctx.name("hotel"));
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
<title>${esc(ctx.t("title.page", { P1: title, P2: ctx.name("hotel") }))}</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
${["site", ...styles].map((name) => `<link rel="stylesheet" href="css/${name}.css">`).join("\n")}
</head>
<body data-page="${page}">
<a class="skip" href="#main">${esc(ctx.t("a11y.skip"))}</a>
<header class="site-header">
<div class="wrap bar">
<a class="wordmark" href="index.html">${hotel}</a>
<nav aria-label="${esc(ctx.t("nav.label"))}"><ul>${nav}</ul></nav>
</div>
</header>
<main id="main" class="wrap" tabindex="-1">
<noscript><p class="notice">${esc(ctx.t("noscript"))}</p></noscript>
${main}
</main>
<footer class="site-footer">
<div class="wrap"><p>${esc(ctx.t("footer.fiction", { P1: ctx.name("hotel") }))}</p></div>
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
 * Date, nights and guests. The search form (maxGuests = largest room) and each room's hold
 * form use the same fields, so js/stay-form.js serves both.
 */
export function stayForm(ctx, { room = null, maxGuests = ctx.maxCapacity, button }) {
  const nights = Array.from({ length: 14 }, (_, i) => i + 1)
    .map((n) => `<option value="${n}">${esc(ctx.tn("count.nights", n, { N1: n }))}</option>`)
    .join("");
  const guests = Array.from({ length: maxGuests }, (_, i) => i + 1)
    .map((n) => `<option value="${n}">${esc(ctx.tn("count.guests", n, { N1: n }))}</option>`)
    .join("");
  const target = room ? ` data-room="${room}"` : ' method="get" action="rooms.html"';
  return `${errorSummary(ctx)}
<form class="stay-form"${target} novalidate>
<div class="fields">
<div class="field">
<label for="checkIn">${esc(ctx.t("step.dates.title"))}</label>
<p class="hint" id="checkIn-hint">${esc(ctx.t("step.dates.hint"))}</p>
<input id="checkIn" name="checkIn" type="date" aria-describedby="checkIn-hint">
</div>
<div class="field">
<label for="nights">${esc(ctx.t("step.nights.title"))}</label>
<select id="nights" name="nights">${nights}</select>
</div>
<div class="field">
<label for="guests">${esc(ctx.t("step.guests.title"))}</label>
<p class="hint" id="guests-hint">${esc(ctx.t("step.guests.hint", { N1: maxGuests }))}</p>
<select id="guests" name="guests" aria-describedby="guests-hint">${guests}</select>
</div>
</div>
<button class="btn" type="submit">${esc(button)}</button>
</form>`;
}
