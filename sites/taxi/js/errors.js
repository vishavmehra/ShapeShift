// Turns a refusal from the backend into the message a visitor reads on a page, and the field it belongs to.
// (The model reads reason.* in copy/en.json instead: backend/runtime-actions.js.)
import { TaxiError } from "../backend/taxi-backend.js";

/** @return { field: input id or "", message } for one TaxiError; anything else is an unexpected failure. */
export function pageError(site, error) {
  if (!(error instanceof TaxiError)) throw error;
  const { t, fmt, helpers } = site;
  const soon = (stepFree) => {
    const at = helpers.earliestPickup(stepFree);
    return { D1: fmt.date(at.date), D2: at.time };
  };
  switch (error.code) {
    case "PLACE_UNKNOWN":
      return { field: error.field, message: t(error.field === "pickup" ? "error.from.required" : "error.to.required") };
    case "SAME_PLACE":
      return { field: "dropoff", message: t("error.to.same") };
    case "DATE_RANGE":
      return { field: "pickupDate", message: t("error.date.range", { D1: fmt.date(helpers.bookableTo()) }) };
    case "TOO_SOON":
      return { field: "pickupTime", message: t("error.time.soon", { N1: helpers.noticeMinutes(false), ...soon(false) }) };
    case "TOO_SOON_STEP_FREE":
      return { field: "pickupTime", message: t("error.time.soon.stepFree", { N1: helpers.noticeMinutes(true) / 60, ...soon(true) }) };
    case "QUOTE_CHANGED":
      return { field: "", message: t("error.quote.changed") };
    case "QUOTE_USED":
      return { field: "", message: t("error.quote.used") };
    case "VALIDATION":
      return { field: "", message: t("error.ride.invalid") };
    default:
      return { field: "", message: t("error.book.failed") };
  }
}
