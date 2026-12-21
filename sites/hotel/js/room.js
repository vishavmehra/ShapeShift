// Room page: hold the room for the chosen dates, then go to the details page.
import { loadSite } from "./site.js";
import { $, showErrors } from "./ui.js";
import { setupStayForm, readStay, fullDateMessage } from "./stay-form.js";

const site = await loadSite();
const form = $(".stay-form");
const roomId = form.dataset.room;
const limits = setupStayForm(site, form);

function holdFailed(error, values) {
  if (error.code === "DATE_FULL") return fullDateMessage(site, values);
  if (error.code === "DATE_RANGE") {
    return site.t("error.date.range", {
      D1: site.fmt.date(limits.from),
      D2: site.fmt.date(limits.to),
    });
  }
  return site.t("error.hold.failed");
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const { values, errors } = readStay(site, form, limits);
  if (errors.length) return showErrors(site, errors);
  let hold;
  try {
    hold = site.actions.hold_room({ room: roomId, ...values });
  } catch (error) {
    return showErrors(site, [{ field: "checkIn", message: holdFailed(error, values) }]);
  }
  // A hold on another room is released so holds do not pile up; name and email are kept.
  const previous = site.draft.get();
  if (previous?.holdId) site.actions.release_hold({ holdId: previous.holdId });
  site.draft.set({
    ...values,
    room: roomId,
    holdId: hold.holdId,
    expiresAt: hold.expiresAt,
    guestName: previous?.guestName,
    guestEmail: previous?.guestEmail,
  });
  location.assign("book.html");
});
