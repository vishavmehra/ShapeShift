// Review page: every price and term before booking (I8), then the confirmation dialog.
// book_room is irreversible, so it is only called after the visitor says yes in the dialog.
import { loadSite } from "./site.js";
import { $, setList, showErrors } from "./ui.js";
import { addDays } from "../backend/dates.js";
import { pageSync } from "./page-sync.js";
import { reviewState } from "./draft.js";
import { watchHold } from "./hold-watch.js";

const site = await loadSite();
const sync = pageSync(site);
const draft = site.draft.get();

// A hold without the guest's details is not "no room held": the details page is the next step.
const state = reviewState(draft);
if (state === "ready") render(draft);
else $(state === "details" ? "#review-details" : "#review-missing").hidden = false;

function render(held) {
  const { nameOf, termOf, quote } = site.helpers;
  const { roomCost, cleaningFee, total } = quote(held.room, held.nights);
  const roomName = nameOf(held.room);
  const cancellation = termOf(site.rooms.find((r) => r.id === held.room).cancellation);
  const datesKey = site.tn("review.dates", held.nights, {
    D1: site.fmt.date(held.checkIn),
    D2: site.fmt.date(addDays(held.checkIn, held.nights)),
    N1: held.nights,
  });
  setList($("#review-list"), [
    site.t("review.room", { P1: roomName }),
    datesKey,
    site.t("review.guests", { N1: held.guests }),
    site.t("review.roomCost", { N1: site.fmt.money(roomCost) }),
    site.t("review.fee.cleaning", { N1: site.fmt.money(cleaningFee) }),
    site.t("review.total", { N1: site.fmt.money(total) }),
    site.t("review.taxes", { T1: termOf("T.taxesIncluded") }),
    site.t("review.cancellation", { T1: cancellation }),
    site.t("review.name", { P1: held.guestName }),
    site.t("review.email", { P1: held.guestEmail }),
  ]);
  $("#review-list li:nth-child(6)").classList.add("total");
  $("#review-main").hidden = false;
  watchHold(site, held, sync);
  $("#book-btn").textContent = site.t("action.book_room.label", { P1: roomName });

  const dialog = $("#confirm");
  const stay = site.tn("count.nights", held.nights, { N1: held.nights });
  $("#confirm-body").textContent = site.t("confirm.body", {
    P1: roomName,
    P2: stay,
    N1: site.fmt.money(total),
    T1: cancellation,
  });
  $("#book-btn").addEventListener("click", () => {
    dialog.showModal();
    $("#confirm-h").focus();
  });
  $("#confirm-no").addEventListener("click", () => dialog.close());
  $("#confirm-yes").addEventListener("click", () => {
    dialog.close();
    book(held);
  });
}

function book(held) {
  const stay = { room: held.room, checkIn: held.checkIn, nights: held.nights, guests: held.guests };
  try {
    const out = site.actions.book_room(
      { holdId: held.holdId, ...stay },
      { guestName: held.guestName, guestEmail: held.guestEmail },
    );
    sync.afterBook({ holdId: held.holdId, ...stay }, out);
    location.assign("confirmation.html");
  } catch (error) {
    const ended = error.code === "HOLD_ENDED";
    showErrors(site, [{ field: "", message: site.t(ended ? "error.hold.ended" : "error.book.failed") }]);
    $("#error-links").hidden = false;
  }
}
