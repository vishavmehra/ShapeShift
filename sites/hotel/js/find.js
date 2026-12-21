// Find a booking: ask the hotel whether a hold turned into a booking (find_booking is a read).
import { loadSite } from "./site.js";
import { $, clearErrors, showErrors } from "./ui.js";

const site = await loadSite();
const form = $("#find-form");
const result = $("#find-result");

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const holdId = form.elements.holdId.value.trim().toUpperCase();
  if (!holdId) {
    result.textContent = "";
    return showErrors(site, [{ field: "holdId", message: site.t("error.ref.required") }]);
  }
  clearErrors();
  const out = site.actions.find_booking({ holdId });
  result.textContent = out.found
    ? site.t("result.ref", { P1: out.bookingId })
    : site.t("find.none", { P1: holdId });
});
