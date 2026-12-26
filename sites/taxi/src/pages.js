// The three pages: home, fare (quote) and booking. Every visible string comes from copy/en.json;
// content that depends on the visitor's ride is filled in by js/*.js and starts hidden.
import { confirmDialog, errorSummary, esc, field, layout, slip } from "./layout.js";
import { assistantSection } from "./assistant-section.js";
import { shapedSection } from "./shaped-section.js";

const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`;
const select = (id, options, extra = "") => `<select id="${id}" name="${id}"${extra}>${options.join("")}</select>`;

function rideForm(ctx) {
  const { t, taxi, name } = ctx;
  const stops = [option("", t("ride.choose")), ...taxi.places.map((id) => option(id, name(id)))];
  const passengers = Array.from({ length: taxi.maxPassengers }, (_, i) => i + 1).map((n) => option(n, ctx.tn("count.passengers", n, { N1: n })));
  const hint = (id) => ` aria-describedby="${id}-hint"`;
  return `<form class="ride-form" method="get" action="quote.html" novalidate>
<div class="fields">
${field(ctx, { id: "pickup", label: t("ride.from.label"), control: select("pickup", stops) })}
${field(ctx, { id: "dropoff", label: t("ride.to.label"), control: select("dropoff", stops) })}
${field(ctx, { id: "pickupDate", label: t("ride.date.label"), hint: t("ride.date.hint"), control: `<input id="pickupDate" name="pickupDate" type="date"${hint("pickupDate")}>` })}
${field(ctx, { id: "pickupTime", label: t("ride.time.label"), hint: t("ride.time.hint"), control: `<input id="pickupTime" name="pickupTime" type="time"${hint("pickupTime")}>` })}
${field(ctx, { id: "passengers", label: t("ride.passengers.label"), hint: t("ride.passengers.hint", { N1: taxi.maxPassengers }), control: select("passengers", passengers, hint("passengers")) })}
</div>
<div class="check">
<input id="stepFree" name="stepFree" type="checkbox" value="1" aria-describedby="stepFree-hint">
<label for="stepFree">${esc(t("ride.stepFree.label"))}</label>
<p class="hint" id="stepFree-hint">${esc(t("ride.stepFree.hint", { T1: ctx.term("T.wavAdvance") }))}</p>
</div>
<button class="btn" type="submit">${esc(t("ride.submit"))}</button>
</form>`;
}

export function home(ctx) {
  const { t, taxi } = ctx;
  const [from, to] = ["airport", "seabreeze"];
  const fare = ctx.backend.helpers.fare(from, to);
  const know = [
    t("know.cancel", { T1: ctx.term("T.freeCancel1h") }),
    t("know.stepFree", { T1: ctx.term("T.wavAdvance") }),
    t("know.notice", { N1: taxi.minNoticeMinutes }),
    t("know.window", { N1: taxi.bookableToDays }),
  ].map((text) => `<li>${esc(text)}</li>`).join("");
  const main = `<div class="hero">
<div class="hero-text">
<h1 class="display">${esc(t("home.h1", { P1: ctx.name("taxis") }))}</h1>
<p class="lede">${esc(t("home.lede", { N1: taxi.places.length }))}</p>
<section class="panel" id="ride" aria-labelledby="ride-h">
<h2 id="ride-h">${esc(t("ride.title"))}</h2>
${errorSummary(ctx)}
${rideForm(ctx)}
</section>
</div>
<section class="example" aria-labelledby="fares-h">
<h2 id="fares-h">${esc(t("fares.title"))}</h2>
<p>${esc(t("fares.intro"))}</p>
${slip(ctx, { caption: t("fares.caption", { P1: ctx.name(from), P2: ctx.name(to) }), fare, id: "example" })}
</section>
</div>
${shapedSection(ctx)}
<section aria-labelledby="know-h">
<h2 id="know-h">${esc(t("know.title"))}</h2>
<ul class="facts">${know}</ul>
<p>${esc(t("know.find"))} <a href="booking.html">${esc(t("know.find.link"))}</a></p>
<p>${esc(t("know.help"))} <a href="help.html">${esc(t("know.help.link"))}</a></p>
</section>
${assistantSection(ctx)}`;
  return layout(ctx, { file: "index.html", title: t("home.title"), page: "home", script: ["request", "assistant", "shaped"], styles: ["assistant", "shaped"], main });
}

export function quote(ctx) {
  const { t } = ctx;
  const row = (key, id) => `<dt>${esc(t(key))}</dt><dd id="${id}"></dd>`;
  const main = `<h1>${esc(t("quote.h1"))}</h1>
${errorSummary(ctx, `<p id="error-links" hidden><a href="booking.html">${esc(t("nav.find"))}</a></p>`)}
<p><a href="index.html#ride">${esc(t("quote.change"))}</a></p>
<div id="quote-main" hidden>
<section aria-labelledby="ride-sum-h">
<h2 id="ride-sum-h">${esc(t("quote.ride.title"))}</h2>
<dl class="facts-list">
${row("quote.label.from", "q-from")}${row("quote.label.to", "q-to")}${row("quote.label.pickup", "q-pickup")}${row("quote.label.passengers", "q-passengers")}${row("quote.label.vehicle", "q-vehicle")}
</dl>
<img id="q-vehicle-img" class="vehicle-art" src="img/vehicle-standard.svg" alt="" width="240" height="100">
</section>
<section aria-labelledby="fare-h">
<h2 id="fare-h">${esc(t("quote.fare.title"))}</h2>
${slip(ctx, { caption: t("quote.fare.caption") })}
<p id="q-cancel"></p>
<p id="q-notice" hidden></p>
</section>
<section class="panel" aria-labelledby="details-h">
<h2 id="details-h">${esc(t("quote.details.title"))}</h2>
<form id="details-form" novalidate>
<p class="hint" id="book-privacy">${esc(t("quote.privacy"))}</p>
<div class="fields">
${field(ctx, { id: "passengerName", label: t("quote.name.label"), control: '<input id="passengerName" name="passengerName" type="text" autocomplete="name" aria-describedby="book-privacy">' })}
${field(ctx, { id: "passengerPhone", label: t("quote.phone.label"), hint: t("quote.phone.hint"), control: '<input id="passengerPhone" name="passengerPhone" type="tel" autocomplete="tel" aria-describedby="passengerPhone-hint">' })}
</div>
<button class="btn" type="submit">${esc(t("action.book_ride.label"))}</button>
</form>
</section>
</div>
${confirmDialog(ctx, { title: t("confirm.title"), yes: t("confirm.yes"), no: t("confirm.no") })}`;
  return layout(ctx, { file: "quote.html", title: t("quote.title"), page: "quote", script: "quote", main });
}

export function booking(ctx) {
  const { t } = ctx;
  const row = (key, id) => `<dt>${esc(t(key))}</dt><dd id="${id}"></dd>`;
  const main = `<h1>${esc(t("booking.h1"))}</h1>
${errorSummary(ctx)}
<p class="notice" id="booking-missing" hidden>${esc(t("booking.missing"))}</p>
<section class="panel" id="booking-find" aria-labelledby="find-h" hidden>
<h2 id="find-h">${esc(t("booking.find.title"))}</h2>
<form method="get" action="booking.html" id="find-form" novalidate>
${field(ctx, { id: "booking", label: t("booking.ref.label"), hint: t("booking.ref.hint"), control: '<input id="booking" name="booking" type="text" autocomplete="off" aria-describedby="booking-hint">' })}
<button class="btn" type="submit">${esc(t("booking.find.submit"))}</button>
</form>
</section>
<div id="booking-main" hidden>
<p class="notice" id="booking-new" hidden>${esc(t("booking.new"))}</p>
<dl class="facts-list">
${row("booking.label.ref", "b-ref")}${row("booking.label.status", "b-status")}${row("quote.label.from", "b-from")}${row("quote.label.to", "b-to")}${row("quote.label.pickup", "b-pickup")}${row("quote.label.passengers", "b-passengers")}${row("quote.label.vehicle", "b-vehicle")}${row("booking.label.total", "b-total")}
</dl>
<p id="b-cancel" tabindex="-1"></p>
<p><button class="btn btn-secondary" id="cancel-btn" type="button" hidden>${esc(t("action.cancel_booking.label"))}</button></p>
<p><a href="index.html">${esc(t("booking.home"))}</a></p>
</div>
${confirmDialog(ctx, { title: t("confirm.cancel.title"), yes: t("confirm.cancel.yes"), no: t("confirm.cancel.no") })}`;
  return layout(ctx, { file: "booking.html", title: t("booking.title"), page: "booking", script: "booking", main });
}
