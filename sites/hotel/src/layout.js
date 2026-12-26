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
 * Every page but the home page also loads the plain "Personalise this site" button (js/shaped-slot.js, register R-6). The home
 * page loads js/shaped.js instead, which makes the same button and the mode chooser. A same-origin module, no inline script.
 * The evidence pages (conformance, accessibility, licences, privacy: tools/build-conformance.mjs, they load css/public.css) are
 * static on purpose and load no script at all (tests/e2e/public-pages.spec.ts), so their header slot stays empty.
 */
const SLOT_SCRIPT = "shaped-slot";
const HOME_FILE = "index.html";
const EVIDENCE_STYLE = "public";

export function layout(ctx, { file, title, page, script, styles = [], main }) {
  const hotel = esc(ctx.name("hotel"));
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
<title>${esc(ctx.t("title.page", { P1: title, P2: ctx.name("hotel") }))}</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="icon" href="favicon-32.png" type="image/png" sizes="32x32">
<meta property="og:type" content="website">
<meta property="og:title" content="${hotel}">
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
<a class="wordmark" href="index.html">${hotel}</a>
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
<p>${esc(ctx.t("footer.fiction", { P1: ctx.name("hotel") }))}</p>
<nav aria-label="${esc(ctx.t("footer.nav.label"))}"><ul>${footer}</ul></nav>
</div>
</footer>
${[].concat(script ?? [], file === HOME_FILE || styles.includes(EVIDENCE_STYLE) ? [] : SLOT_SCRIPT).map((name) => `<script type="module" src="js/${name}.js"></script>\n`).join("")}</body>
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
