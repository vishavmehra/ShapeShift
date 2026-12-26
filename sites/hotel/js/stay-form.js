// Shared by the search form (home, rooms) and the hold form (room pages): prefill from the
// query string, set the date window, validate on submit.
import { addDays } from "../backend/dates.js";

export function setupStayForm(site, form) {
  const { from, to } = site.helpers.bookableWindow();
  const date = form.elements.checkIn;
  date.min = from;
  date.max = to;
  const windowText = site.t("form.date.window", { D1: site.fmt.date(from), D2: site.fmt.date(to) });
  const hint = document.getElementById("checkIn-hint");
  hint.textContent = `${hint.textContent}. ${windowText}`;
  // Prefill from the query string, keeping only values the selects offer.
  for (const name of ["checkIn", "nights", "guests"]) {
    const value = site.params.get(name);
    if (value === null) continue;
    const field = form.elements[name];
    const offered = field.tagName !== "SELECT" || [...field.options].some((o) => o.value === value);
    if (offered) field.value = value;
  }
  return { from, to };
}

/** Returns { values, errors }. errors is [{ field, message }]. */
export function readStay(site, form, { from, to }) {
  const date = form.elements.checkIn.value;
  const errors = [];
  if (!date || Number.isNaN(Date.parse(date))) {
    errors.push({ field: "checkIn", message: site.t("error.date.required") });
  } else if (date < from || date > to) {
    errors.push({
      field: "checkIn",
      message: site.t("error.date.range", { D1: site.fmt.date(from), D2: site.fmt.date(to) }),
    });
  }
  const values = {
    checkIn: date,
    nights: Number(form.elements.nights.value),
    guests: Number(form.elements.guests.value),
  };
  return { values, errors };
}

/** The "date is full" message with the nearest free dates, from the helper. */
export function fullDateMessage(site, values) {
  const alts = site.helpers.nearestFreeDates(values).map((d) => site.fmt.date(d));
  if (alts.length === 2) return site.t("error.date.full", { D1: alts[0], D2: alts[1] });
  if (alts.length === 1) return site.t("error.date.full.one", { D1: alts[0] });
  return site.t("error.date.full.none");
}

/**
 * Why a hold failed, and the field the message belongs to (so the error summary links to it).
 * @return {{ field: string, message: string }}
 */
export function holdFailure(site, error, values, { roomId, limits }) {
  if (error.code === "GUESTS_EXCEEDED") {
    const max = site.rooms.find((room) => room.id === roomId).maxGuests;
    return { field: "guests", message: site.t("error.guests.tooMany", { N1: max }) };
  }
  if (error.code === "DATE_FULL") return { field: "checkIn", message: fullDateMessage(site, values) };
  if (error.code === "DATE_RANGE") {
    return { field: "checkIn", message: site.t("error.date.range", { D1: site.fmt.date(limits.from), D2: site.fmt.date(limits.to) }) };
  }
  return { field: "checkIn", message: site.t("error.hold.failed") };
}

/** The empty state's way on: the nearest free check-in days as one-tap choices, each a link that repeats the search from that day. */
export function nearestStays(site, values) {
  return site.helpers.nearestFreeDates(values).map((checkIn) => ({
    label: site.t("rooms.none.alt.link", { D1: site.fmt.date(checkIn) }),
    query: new URLSearchParams({ checkIn, nights: values.nights, guests: values.guests }).toString(),
  }));
}

export const checkOut = (values) => addDays(values.checkIn, values.nights);
