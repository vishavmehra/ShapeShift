// Pages of the booking path: details, review, confirmation, and find a booking.
// Content that depends on the visitor's draft is filled in by js/*.js; each such block starts
// hidden and is revealed once the draft is found.
import { errorSummary, esc, layout } from "./layout.js";

const missing = (ctx, id, messageKey) => `<div id="${id}" hidden>
<p class="notice">${esc(ctx.t(messageKey))}</p>
<p><a class="btn" href="rooms.html" data-restart>${esc(ctx.t("book.choose.again"))}</a></p>
</div>`;

/** The hold's clock (js/hold-watch.js). The status is an alert: the warning and the end are spoken once, at once. */
const holdBlock = (t, afterTime = "") => `<p id="hold-until" tabindex="-1"></p>
${afterTime}<div id="hold-status" role="alert"></div>
<p><button class="btn btn-secondary" id="hold-more" type="button" hidden>${esc(t("hold.more"))}</button></p>
<p id="hold-again" hidden><a class="btn" id="hold-again-link" href="rooms.html" data-restart>${esc(t("book.choose.again"))}</a></p>`;

export function book(ctx) {
  const { t } = ctx;
  const main = `<h1>${esc(t("book.title"))}</h1>
${missing(ctx, "book-missing", "error.hold.missing")}
<div id="book-main" hidden>
<p class="lede" id="book-summary"></p>
${holdBlock(t, '<p id="hold-ref"></p>\n')}
<div class="panel">
${errorSummary(ctx)}
<form id="details-form" novalidate>
<p class="hint" id="book-privacy">${esc(t("book.privacy"))}</p>
<div class="fields">
<div class="field">
<label for="guestName">${esc(t("step.name.title"))}</label>
<input id="guestName" name="guestName" type="text" autocomplete="name" aria-describedby="book-privacy">
</div>
<div class="field">
<label for="guestEmail">${esc(t("step.email.title"))}</label>
<p class="hint" id="guestEmail-hint">${esc(t("step.email.why"))}</p>
<input id="guestEmail" name="guestEmail" type="email" autocomplete="email" aria-describedby="guestEmail-hint">
</div>
</div>
<div class="actions">
<button class="btn" type="submit">${esc(t("book.next"))}</button>
<button class="btn btn-secondary" id="release" type="button">${esc(t("book.release"))}</button>
</div>
</form>
</div>
</div>`;
  return layout(ctx, { file: "book.html", title: t("book.title"), page: "book", script: "book", main });
}

export function review(ctx) {
  const { t } = ctx;
  const links = `<p id="error-links" hidden><a href="find-booking.html">${esc(t("nav.find"))}</a> <a href="rooms.html" data-restart>${esc(t("book.choose.again"))}</a></p>`;
  const main = `<h1>${esc(t("step.review.title"))}</h1>
${missing(ctx, "review-missing", "error.hold.missing")}
<div id="review-details" hidden>
<p class="notice">${esc(t("error.details.missing"))}</p>
<p><a class="btn" href="book.html">${esc(t("book.details.go"))}</a></p>
</div>
<div id="review-main" hidden>
${holdBlock(t)}
<ul class="summary" id="review-list"></ul>
<p><a href="book.html">${esc(t("review.change"))}</a></p>
${errorSummary(ctx, links)}
<p><button class="btn" id="book-btn" type="button"></button></p>
</div>
<dialog id="confirm" aria-labelledby="confirm-h">
<h2 id="confirm-h" tabindex="-1">${esc(t("confirm.title"))}</h2>
<p id="confirm-body"></p>
<div class="actions">
<button class="btn btn-secondary" id="confirm-no" type="button">${esc(t("confirm.no"))}</button>
<button class="btn" id="confirm-yes" type="button">${esc(t("confirm.yes"))}</button>
</div>
</dialog>`;
  return layout(ctx, { file: "review.html", title: t("step.review.title"), page: "review", script: "review", main });
}

export function confirmation(ctx) {
  const { t } = ctx;
  const main = `<h1>${esc(t("result.title"))}</h1>
<div id="confirmation-missing" hidden>
<p class="notice">${esc(t("confirm.missing"))}</p>
<p><a href="find-booking.html">${esc(t("nav.find"))}</a></p>
</div>
<div id="confirmation-main" hidden>
<p class="lede" id="reference"></p>
<ul class="summary" id="receipt-list"></ul>
<p><a class="btn" href="index.html">${esc(t("confirm.home"))}</a></p>
</div>`;
  return layout(ctx, { file: "confirmation.html", title: t("result.title"), page: "confirmation", script: "confirmation", main });
}

export function findBooking(ctx) {
  const { t } = ctx;
  const main = `<h1>${esc(t("find.title"))}</h1>
<p class="lede">${esc(t("find.intro"))}</p>
<div class="panel">
${errorSummary(ctx)}
<form id="find-form" novalidate>
<div class="fields">
<div class="field">
<label for="holdId">${esc(t("find.ref.label"))}</label>
<p class="hint" id="holdId-hint">${esc(t("find.ref.hint"))}</p>
<input id="holdId" name="holdId" type="text" autocomplete="off" aria-describedby="holdId-hint">
</div>
</div>
<button class="btn" type="submit">${esc(t("find.submit"))}</button>
</form>
<p class="result" id="find-result" role="status"></p>
</div>`;
  return layout(ctx, { file: "find-booking.html", title: t("find.title"), page: "find", script: "find", main });
}
