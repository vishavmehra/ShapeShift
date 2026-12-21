// Home and rooms pages: validate the search form, and on the rooms page show what is free.
import { loadSite } from "./site.js";
import { $, clearErrors, showErrors } from "./ui.js";
import { setupStayForm, readStay, fullDateMessage } from "./stay-form.js";

const site = await loadSite();
const form = $(".stay-form");
const limits = setupStayForm(site, form);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const { errors } = readStay(site, form, limits);
  if (errors.length) showErrors(site, errors);
  else form.submit();
});

if (document.body.dataset.page === "rooms" && site.params.has("checkIn")) {
  showResults();
}

function showResults() {
  const { values, errors } = readStay(site, form, limits);
  if (errors.length) return showErrors(site, errors);
  let result;
  try {
    result = site.actions.search_rooms(values);
  } catch {
    return showErrors(site, [{ field: "checkIn", message: site.t("error.date.required") }]);
  }
  const free = new Set(result.rooms.map((room) => room.id));
  const nights = site.tn("count.nights", values.nights, { N1: values.nights });
  const guests = site.tn("count.guests", values.guests, { N1: values.guests });
  $("h1").textContent = result.count
    ? site.tn("step.room.title", result.count, { N1: result.count })
    : site.t("rooms.none.title");
  $("#rooms-summary").textContent = site.t("rooms.summary", {
    P1: nights,
    D1: site.fmt.date(values.checkIn),
    P2: guests,
  });
  const query = new URLSearchParams({ checkIn: values.checkIn, nights: values.nights, guests: values.guests });
  document.querySelectorAll("li.room").forEach((item) => {
    const id = item.dataset.room;
    item.hidden = !free.has(id);
    if (item.hidden) return;
    const { total, cleaningFee } = site.helpers.quote(id, values.nights);
    const line = $(".stay-total", item);
    line.textContent = site.t("rooms.card.total", {
      P1: nights,
      N1: site.fmt.money(total),
      N2: site.fmt.money(cleaningFee),
    });
    line.hidden = false;
    $("a.btn", item).href = `room-${id}.html?${query}`;
  });
  if (!result.count) {
    const fits = values.guests <= site.helpers.maxCapacity;
    $("#no-rooms").textContent = fits ? fullDateMessage(site, values) : site.t("rooms.none.guests");
    $("#no-rooms").hidden = false;
  }
  clearErrors();
}
