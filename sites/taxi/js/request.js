// Home page: the ride form. The browser submits it as a plain GET to quote.html; this script only
// stops a request the site would refuse and shows why, next to the field (WCAG 3.3.1, 3.3.3).
import { loadSite } from "./site.js";
import { $, clearErrors, showErrors } from "./ui.js";
import { pageError } from "./errors.js";

const site = await loadSite();
const form = $(".ride-form");
const date = $("#pickupDate");
date.min = site.helpers.earliestPickup(false).date;
date.max = site.helpers.bookableTo();

/** The form's values as the backend takes them. */
const rideOf = () => ({
  pickup: $("#pickup").value,
  dropoff: $("#dropoff").value,
  pickupDate: date.value,
  pickupTime: $("#pickupTime").value,
  passengers: Number($("#passengers").value),
  stepFree: $("#stepFree").checked,
});

form.addEventListener("submit", (event) => {
  const ride = rideOf();
  const errors = [];
  if (!ride.pickup) errors.push({ field: "pickup", message: site.t("error.from.required") });
  if (!ride.dropoff) errors.push({ field: "dropoff", message: site.t("error.to.required") });
  else if (ride.dropoff === ride.pickup) errors.push({ field: "dropoff", message: site.t("error.to.same") });
  if (!ride.pickupDate) errors.push({ field: "pickupDate", message: site.t("error.date.required") });
  if (!ride.pickupTime) errors.push({ field: "pickupTime", message: site.t("error.time.required") });
  // The same read the quote page makes, so a refusal here is the refusal there.
  if (errors.length === 0) {
    try {
      site.actions.get_ride_quote(ride);
    } catch (error) {
      errors.push(pageError(site, error));
    }
  }
  if (errors.length === 0) return clearErrors(); // the browser goes on to quote.html
  event.preventDefault();
  showErrors(site, errors);
});
