// What Site mode needs from the taxi's own files, as plain data (no DOM, so node tests run it):
// the action contracts in the shape the engine reads, the price fields of a schema, the currency of a
// price, and the basis invariant I8 judges the booking review against (without it a review fails closed).

/** The one irreversible action, and so the one review (flow step `review` commits it). */
const REVIEWED = "book_ride";
/** `reviewDetails` key to the data field that carries it, where they differ (shapeshift-spec.json binds them, D-75). */
const ALIASES = { pickup: "pickupName", dropoff: "dropoffName", pickupAt: "pickupDate", cancellation: "cancellationTerm" };
/** The action whose answer holds the prices the review must show (D-89). */
const QUOTE = "get_ride_quote";

const isObject = (value) => typeof value === "object" && value !== null;

/** backend/contracts.js (name to contract) as the engine's action list. */
export function contractList(contracts) {
  return Object.entries(contracts).map(([name, c]) => ({
    name,
    description: name,
    effect: c.effect,
    inputSchema: c.inputSchema,
    ...(c.outputSchema ? { outputSchema: c.outputSchema } : {}),
    ...(c.slyReads ? { slyData: { reads: [...c.slyReads], writes: [] } } : {}),
  }));
}

/** Names of the properties marked `"x-ss-kind": "price"` anywhere in a schema (arrays included). */
export function priceFieldsOf(schema) {
  const found = new Set();
  const walk = (node) => {
    if (!isObject(node)) return;
    walk(node.items);
    for (const [name, sub] of Object.entries(isObject(node.properties) ? node.properties : {})) {
      if (isObject(sub) && sub["x-ss-kind"] === "price") found.add(name);
      walk(sub);
    }
  };
  walk(schema);
  return [...found];
}

/** Price field (by name) to the taxi's currency; anything else is not money. Every contract's answers count. */
export function currencyOf(contracts, currency) {
  const prices = new Set(contracts.flatMap((c) => priceFieldsOf(c.outputSchema)));
  return (leaf) => (prices.has(leaf) ? currency : undefined);
}

/** The `review` option of startSite: what I8 judges a review of one irreversible action against. */
export function reviewBasisFor(contracts, backendContracts) {
  const details = backendContracts[REVIEWED]?.reviewDetails;
  const quote = contracts.find((c) => c.name === QUOTE);
  if (!Array.isArray(details) || !quote) throw new Error(`${REVIEWED} has no reviewDetails, or ${QUOTE} is missing`);
  const basis = { reviewDetails: [...details], aliases: { ...ALIASES }, priceFields: priceFieldsOf(quote.outputSchema) };
  return (action) => (action === REVIEWED ? basis : undefined);
}
