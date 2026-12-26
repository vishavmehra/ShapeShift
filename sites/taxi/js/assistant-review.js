// The assistant's confirmation dialog: the words and details (plain data, so tests can read them)
// and the dialog itself (the skill's templates/site.js dialog, with its words from the copy table).
import { TaxiError } from "../backend/taxi-backend.js";
import { refusalFor } from "../backend/runtime-actions.js";

const DIALOGS = ["book_ride", "cancel_booking"];
export const hasDialog = (action) => DIALOGS.includes(action);

/**
 * @param site  what js/site.js builds
 * @param item  { action, origin, effect, arguments } as the runtime passes to onActionConfirm
 * @return {title, sentence, confirm, decline, rows, details:[[label, value]], exact} or {refusal} when
 *         the site's own check would refuse the call
 */
export function dialogContent(site, item) {
  const { t, tn, fmt, backend } = site;
  let facts;
  try {
    facts = backend.helpers.preview(item.action, item.arguments);
  } catch (error) {
    if (!(error instanceof TaxiError)) throw error;
    return { refusal: refusalFor(site, error).reason };
  }
  const values = {
    bookingId: facts.bookingId,
    pickup: facts.pickupName,
    dropoff: facts.dropoffName,
    pickupAt: t("fmt.pickupAt", { D1: fmt.date(facts.pickupDate), D2: facts.pickupTime }),
    passengers: tn("count.passengers", facts.passengers, { N1: facts.passengers }),
    vehicle: facts.vehicle,
    baseFare: fmt.money(facts.baseFare),
    perKm: fmt.money(facts.perKm),
    distanceFare: t("fmt.distanceFare", { N1: fmt.money(facts.distanceFare), N2: facts.distanceKm, N3: fmt.money(facts.perKm) }),
    total: fmt.money(facts.total),
    cancellation: facts.cancellationTerm,
  };
  // The contract names what the visitor sees, so book_ride shows every fare line (I8, D-39, D-42).
  const shown = backend.contracts[item.action].reviewDetails;
  const key = (part) => `assistant.dialog.${item.action}.${part}`;
  const rows = shown.map((name) => [`assistant.label.${name}`, String(values[name])]);
  return {
    title: t(key("title")),
    sentence: t(key("sentence"), { N1: values.total, T1: facts.cancellationTerm }),
    confirm: t(key("confirm")),
    decline: t(key("decline")),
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
  dialog.append(heading, sentence, list, exact, declineButton, confirmButton); // No first, as on the page's dialog
  document.body.append(dialog);
  dialog.showModal();
}
