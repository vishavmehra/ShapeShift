// Booking page: look up a booking by its reference, show its status and let the visitor cancel it.
// cancel_booking is irreversible (D-120), so it is only called after the visitor says yes in the dialog.
import { loadSite } from "./site.js";
import { $, clearErrors, showErrors } from "./ui.js";
import { ask } from "./ask.js";

const site = await loadSite();
const { t, tn, fmt, params } = site;
const id = (params.get("booking") ?? "").trim();

/** The booking, or null when the site has none with this reference (a reference of the wrong shape too). */
function lookup(reference) {
  try {
    const found = site.actions.get_booking({ bookingId: reference });
    return found.found ? found : null;
  } catch {
    return null;
  }
}

function render(b) {
  const set = (target, text) => ($(target).textContent = text);
  set("#b-ref", b.bookingId);
  set("#b-status", t(`booking.status.${b.status}`));
  set("#b-from", b.pickupName);
  set("#b-to", b.dropoffName);
  set("#b-pickup", t("fmt.pickupAt", { D1: fmt.date(b.pickupDate), D2: b.pickupTime }));
  set("#b-passengers", tn("count.passengers", b.passengers, { N1: b.passengers }));
  set("#b-vehicle", b.vehicle);
  set("#b-total", fmt.money(b.total));
  const [untilDate, untilTime] = b.freeCancelUntil.split("T");
  set("#b-cancel", b.status === "cancelled" ? t("booking.cancelled") : b.canCancel
    ? t("booking.cancel.until", { T1: b.cancellationTerm, D1: fmt.date(untilDate), D2: untilTime })
    : t("booking.cancel.late"));
  $("#cancel-btn").hidden = !b.canCancel;
  $("#booking-new").hidden = !(params.get("new") === "1" && b.status === "confirmed");
  $("#booking-main").hidden = false;
}

const booking = id ? lookup(id) : null;
if (booking) {
  render(booking);
} else {
  if (id) $("#booking-missing").hidden = false;
  $("#booking").value = id;
  $("#booking-find").hidden = false;
}

$("#find-form").addEventListener("submit", (event) => {
  if ($("#booking").value.trim()) return clearErrors(); // the browser goes on to booking.html
  event.preventDefault();
  showErrors(site, [{ field: "booking", message: t("error.ref.required") }]);
});

$("#cancel-btn").addEventListener("click", async () => {
  const b = lookup(id);
  if (!b) return;
  const body = t("confirm.cancel.body", { P1: b.pickupName, P2: b.dropoffName, D1: fmt.date(b.pickupDate), D2: b.pickupTime });
  if (!(await ask($("#confirm"), body))) return;
  try {
    site.actions.cancel_booking({ bookingId: id });
    render(lookup(id));
    $("#b-cancel").focus();
  } catch {
    showErrors(site, [{ field: "", message: t("error.cancel.failed") }]);
  }
});
