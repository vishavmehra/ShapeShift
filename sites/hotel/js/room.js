// Room page: hold the room for the chosen dates, then go to the details page.
import { loadSite } from "./site.js";
import { $, showErrors } from "./ui.js";
import { setupStayForm, readStay, holdFailure } from "./stay-form.js";
import { pageSync } from "./page-sync.js";

const site = await loadSite();
const sync = pageSync(site);
const form = $(".stay-form");
const roomId = form.dataset.room;
const limits = setupStayForm(site, form);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const { values, errors } = readStay(site, form, limits);
  if (errors.length) return showErrors(site, errors);
  let hold;
  try {
    hold = site.actions.hold_room({ room: roomId, ...values });
  } catch (error) {
    return showErrors(site, [holdFailure(site, error, values, { roomId, limits })]);
  }
  // A hold on another room is released so holds do not pile up; name and email are kept.
  sync.afterHold({ room: roomId, ...values }, hold);
  location.assign("book.html");
});
