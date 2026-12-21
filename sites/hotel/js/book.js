// Details page: shows the held room, warns before the hold ends (WCAG 2.2.1), collects the
// guest's name and email, then goes to the review page.
import { loadSite } from "./site.js";
import { $, showErrors } from "./ui.js";
import { pageSync } from "./page-sync.js";

const site = await loadSite();
const sync = pageSync(site);
const draft = site.draft.get();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

if (!draft?.holdId) {
  $("#book-missing").hidden = false;
} else {
  start(draft);
}

function start(held) {
  $("#book-main").hidden = false;
  const nights = site.tn("count.nights", held.nights, { N1: held.nights });
  const guests = site.tn("count.guests", held.guests, { N1: held.guests });
  $("#book-summary").textContent = site.t("book.summary", {
    P1: site.backend.helpers.nameOf(held.room),
    P2: nights,
    D1: site.fmt.date(held.checkIn),
    P3: guests,
  });
  $("#hold-ref").textContent = site.t("hold.ref", { P1: held.holdId });
  const form = $("#details-form");
  form.elements.guestName.value = held.guestName ?? "";
  form.elements.guestEmail.value = held.guestEmail ?? "";
  watchHold(held);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const guestName = form.elements.guestName.value.trim();
    const guestEmail = form.elements.guestEmail.value.trim();
    const errors = [];
    if (!guestName) errors.push({ field: "guestName", message: site.t("error.name.required") });
    if (!guestEmail) errors.push({ field: "guestEmail", message: site.t("error.email.required") });
    else if (!EMAIL.test(guestEmail)) errors.push({ field: "guestEmail", message: site.t("error.email.invalid") });
    if (errors.length) return showErrors(site, errors);
    if (Date.parse(site.draft.get().expiresAt) <= Date.now()) {
      return showErrors(site, [{ field: "", message: site.t("error.hold.ended") }]);
    }
    site.draft.set({ ...site.draft.get(), guestName, guestEmail });
    location.assign("review.html");
  });

  $("#release").addEventListener("click", () => {
    site.actions.release_hold({ holdId: held.holdId });
    sync.afterRelease(held.holdId);
    location.assign("rooms.html");
  });
}

function watchHold(held) {
  let expiresAt = Date.parse(held.expiresAt);
  const status = $("#hold-status");
  const more = $("#hold-more");
  const showUntil = () => {
    $("#hold-until").textContent = site.t("step.hold.done", {
      D1: site.t("time.hotel", { D1: site.fmt.time(expiresAt) }),
    });
  };
  showUntil();
  let warned = false;
  const tick = () => {
    const left = expiresAt - Date.now();
    if (left <= 0) {
      status.textContent = site.t("hold.ended");
      more.hidden = true;
      $("#hold-again").hidden = false;
      clearInterval(timer);
    } else if (left <= site.hotel.holdWarnSeconds * 1000 && !warned) {
      warned = true;
      status.textContent = site.t("hold.warning");
      more.hidden = false;
    }
  };
  const timer = setInterval(tick, 1000);
  tick();
  more.addEventListener("click", () => {
    try {
      const extended = site.actions.extend_hold({ holdId: held.holdId });
      sync.afterExtend(held.holdId, extended);
      expiresAt = Date.parse(extended.expiresAt);
    } catch {
      status.textContent = site.t("hold.ended");
      return;
    }
    warned = false;
    more.hidden = true;
    showUntil();
    status.textContent = site.t("step.hold.done", {
      D1: site.t("time.hotel", { D1: site.fmt.time(expiresAt) }),
    });
  });
}
