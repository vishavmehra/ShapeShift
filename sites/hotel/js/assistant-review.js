// What SHAPESHIFT's confirmation lists for a write, from the site's own contract: the lines (label key and the value the site
// formats) and the exact call, as plain data. The chat opens no dialog of its own (D-158); the words around the lines are the engine's.
import { HotelError } from "../backend/hotel-backend.js";
import { refusalFor } from "../backend/runtime-actions.js";

const WRITES = ["hold_room", "release_hold", "extend_hold"];
export const hasDialog = (action) => WRITES.includes(action) || action === "book_room";

/**
 * @param site  what js/site.js builds
 * @param item  { action, origin, effect, arguments } as the runtime passes to onActionConfirm
 * @return {rows:[[label key, value]], details:[[label, value]], exact} or {refusal} when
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
  // The contract names what the visitor sees, so book_room shows every fee (I8, D-39, D-42). Its slyReads
  // (the guest's name and email) are private: the review screen shows them from the vault, this dialog never does.
  const contract = backend.contracts[item.action];
  const shown = contract.reviewDetails.filter((name) => !contract.slyReads?.includes(name));
  // The lines the visitor sees: the label's copy key and the value the site formatted.
  const rows = shown.map((name) => [`assistant.label.${name}`, String(values[name])]);
  return {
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
