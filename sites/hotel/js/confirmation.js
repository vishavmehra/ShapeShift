// Confirmation page: the reference and the stay, from the receipt saved by the review page.
import { loadSite } from "./site.js";
import { $, setList } from "./ui.js";
import { addDays } from "../backend/dates.js";

const site = await loadSite();
const receipt = site.receipt.get();

if (!receipt) {
  $("#confirmation-missing").hidden = false;
} else {
  $("#reference").textContent = site.t("result.ref", { P1: receipt.bookingId });
  setList($("#receipt-list"), [
    site.t("review.room", { P1: site.helpers.nameOf(receipt.room) }),
    site.tn("review.dates", receipt.nights, {
      D1: site.fmt.date(receipt.checkIn),
      D2: site.fmt.date(addDays(receipt.checkIn, receipt.nights)),
      N1: receipt.nights,
    }),
    site.t("review.guests", { N1: receipt.guests }),
    site.t("review.total", { N1: site.fmt.money(receipt.total) }),
    site.t("review.cancellation", { T1: receipt.cancellation }),
  ]);
  $("#confirmation-main").hidden = false;
}
