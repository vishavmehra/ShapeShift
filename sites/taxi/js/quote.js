// Fare page: the quote for the ride in the address, the fare as a slip, then the passenger's details
// and the booking. book_ride is irreversible, so it is only called after the visitor says yes in the dialog.
import { loadSite } from "./site.js";
import { $, showErrors, clearErrors } from "./ui.js";
import { pageError } from "./errors.js";
import { ask } from "./ask.js";
import { TaxiError } from "../backend/taxi-backend.js";
import { contracts } from "../backend/contracts.js";
import { check } from "../backend/schema.js";

const site = await loadSite();
const { t, tn, fmt, params } = site;
const ride = {
  pickup: params.get("pickup") ?? "",
  dropoff: params.get("dropoff") ?? "",
  pickupDate: params.get("pickupDate") ?? "",
  pickupTime: params.get("pickupTime") ?? "",
  passengers: Number(params.get("passengers")),
  stepFree: params.get("stepFree") === "1",
};

let quote = null;
try {
  quote = site.actions.get_ride_quote(ride);
} catch (error) {
  showErrors(site, [pageError(site, error)]);
}
if (quote) render(quote);

function render(q) {
  const set = (id, text) => ($(id).textContent = text);
  set("#q-from", q.pickupName);
  set("#q-to", q.dropoffName);
  set("#q-pickup", t("fmt.pickupAt", { D1: fmt.date(q.pickupDate), D2: q.pickupTime }));
  set("#q-passengers", tn("count.passengers", q.passengers, { N1: q.passengers }));
  set("#q-vehicle", q.vehicle);
  // Decorative: the vehicle is named in the row above, so the picture has no alternative text.
  $("#q-vehicle-img").src = q.stepFree ? "img/vehicle-stepfree.svg" : "img/vehicle-standard.svg";
  set("#slip-base", fmt.money(q.baseFare));
  set("#slip-distance-label", t("slip.distance", { N1: q.distanceKm, N2: fmt.money(q.perKm) }));
  set("#slip-distance", fmt.money(q.distanceFare));
  set("#slip-total", fmt.money(q.total));
  set("#q-cancel", t("quote.cancel", { T1: q.cancellationTerm }));
  if (q.stepFreeNotice) {
    set("#q-notice", t("quote.notice", { T1: q.stepFreeNotice }));
    $("#q-notice").hidden = false;
  }
  $("#quote-main").hidden = false;
}

/** The passenger's name and phone, checked with the same schema the backend uses. */
function detailsErrors(details) {
  const { properties } = contracts.book_ride.slySchema;
  const errors = [];
  if (!details.passengerName || check(properties.passengerName, details.passengerName).length) {
    errors.push({ field: "passengerName", message: t("error.name.required") });
  }
  if (!details.passengerPhone) errors.push({ field: "passengerPhone", message: t("error.phone.required") });
  else if (check(properties.passengerPhone, details.passengerPhone).length) errors.push({ field: "passengerPhone", message: t("error.phone.invalid") });
  return errors;
}

$("#details-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const details = { passengerName: $("#passengerName").value.trim(), passengerPhone: $("#passengerPhone").value.trim() };
  const errors = detailsErrors(details);
  if (errors.length > 0) return showErrors(site, errors);
  clearErrors();
  const args = { quoteId: quote.quoteId, ...ride };
  try {
    site.helpers.preview("book_ride", args); // a ride the site would refuse needs no dialog
  } catch (error) {
    return showErrors(site, [pageError(site, error)]);
  }
  const body = t("confirm.body", {
    P1: quote.pickupName, P2: quote.dropoffName, D1: fmt.date(quote.pickupDate), D2: quote.pickupTime,
    N1: fmt.money(quote.total), T1: quote.cancellationTerm,
  });
  if (!(await ask($("#confirm"), body))) return;
  try {
    const out = site.actions.book_ride(args, details);
    location.assign(`booking.html?booking=${encodeURIComponent(out.bookingId)}&new=1`);
  } catch (error) {
    showErrors(site, [error instanceof TaxiError ? pageError(site, error) : { field: "", message: t("error.book.failed") }]);
    $("#error-links").hidden = false;
  }
});
