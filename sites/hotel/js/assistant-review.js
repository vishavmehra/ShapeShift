// The assistant's confirmation dialog: the words and details (plain data, so tests can read them)
// and the dialog itself (the skill's templates/site.js dialog, with its words from the copy table).
import { HotelError } from "../backend/hotel-backend.js";
import { refusalFor } from "../backend/runtime-actions.js";

const WRITES = ["hold_room", "release_hold", "extend_hold"];
export const hasDialog = (action) => WRITES.includes(action) || action === "book_room";

/**
 * @param site  what js/site.js builds
 * @param item  { action, origin, effect, arguments } as the runtime passes to onActionConfirm
 * @return {title, sentence, confirm, decline, details:[[label, value]], exact} or {refusal} when
 *         the site's own check would refuse the call
 */
export function dialogContent(site, item) {
  const { t, tn, fmt, hotel, backend } = site;
  const { nameOf, termOf, preview } = backend.helpers;
  let facts;
  try {
    facts = preview(item.action, item.arguments);
  } catch (error) {
    if (!(error instanceof HotelError)) throw error;
    return { refusal: refusalFor(site, error, item.arguments).reason };
  }
  const cancellation = termOf(site.rooms.find((r) => r.id === facts.roomId).cancellation);
  const minutes = tn("count.minutes", hotel.holdMinutes, { N1: hotel.holdMinutes });
  const values = {
    holdId: facts.holdId,
    room: nameOf(facts.roomId),
    checkIn: fmt.date(facts.checkIn),
    nights: facts.nights,
    guests: facts.guests,
    roomCost: facts.roomCost !== undefined && fmt.money(facts.roomCost),
    cleaningFee: facts.cleaningFee !== undefined && fmt.money(facts.cleaningFee),
    total: facts.total !== undefined && fmt.money(facts.total),
    cancellation,
    holdMinutes: minutes, // a hold lasts this long
    extraMinutes: minutes, // an extension holds the room this long from now
  };
  // The contract names what the visitor sees, so book_room shows every fee (I8, D-39, D-42).
  const shown = backend.contracts[item.action].reviewDetails;
  const key = (part) => `assistant.dialog.${item.action}.${part}`;
  const words =
    item.action === "book_room"
      ? {
          title: t("confirm.title"),
          sentence: t("confirm.body", {
            P1: values.room,
            P2: tn("count.nights", facts.nights, { N1: facts.nights }),
            N1: values.total,
            T1: cancellation,
          }),
          confirm: t("confirm.yes"),
          decline: t("confirm.no"),
        }
      : {
          title: t(key("title")),
          sentence: t(key("sentence"), { N1: hotel.holdMinutes }),
          confirm: t(key("confirm")),
          decline: t(key("decline")),
        };
  // The lines the visitor sees: the label's copy key and the value the site formatted.
  const rows = shown.map((name) => [`assistant.label.${name}`, String(values[name])]);
  return {
    ...words,
    rows,
    details: rows.map(([labelKey, value]) => [t(labelKey), value]),
    exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
  };
}

/**
 * What SHAPESHIFT's confirm dialog lists for one item (PortOptions.reviewDetails): label copy key to the
 * value the site formatted, in the contract's order. Throws the site's own reason when the site would
 * refuse the call (or has no dialog for it), so the engine shows no dialog and the agent gets the reason.
 */
export function reviewDetails(site, item) {
  if (!hasDialog(item.action)) throw new Error(site.t("reason.DECLINED"));
  const content = dialogContent(site, item);
  if (content.refusal) throw new Error(content.refusal);
  return Object.fromEntries(content.rows);
}

/** Opens the dialog and resolves true only when the visitor presses the confirm button. */
export function openDialog(site, content, resolve) {
  const dialog = document.createElement("dialog");
  dialog.className = "assistant-review";
  dialog.setAttribute("aria-labelledby", "assistant-review-title");
  const heading = document.createElement("h2");
  heading.id = "assistant-review-title";
  heading.textContent = content.title;
  // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
  heading.tabIndex = -1;
  heading.autofocus = true;
  const sentence = document.createElement("p");
  sentence.textContent = content.sentence;
  const list = document.createElement("dl");
  for (const [label, value] of content.details) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    list.append(term, description);
  }
  const exact = document.createElement("details");
  const exactLabel = document.createElement("summary");
  exactLabel.textContent = site.t("assistant.technical");
  const exactText = document.createElement("pre");
  exactText.textContent = content.exact;
  exact.append(exactLabel, exactText);
  const confirmButton = document.createElement("button");
  confirmButton.textContent = content.confirm;
  confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
  const declineButton = document.createElement("button");
  declineButton.className = "assistant-decline";
  declineButton.textContent = content.decline;
  declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
  // Escape also closes the dialog, without "confirm".
  dialog.addEventListener("close", () => {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  });
  dialog.append(heading, sentence, list, exact, declineButton, confirmButton); // No first, as on review.html
  document.body.append(dialog);
  dialog.showModal();
}
