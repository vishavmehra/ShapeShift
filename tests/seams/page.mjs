// Test page for tests/e2e/seams.spec.ts and seams-confirm.spec.ts. It is served by tests/support/serve.mjs
// at /__seams__/ on the hotel's own origin, so it can do what the hotel's assistant does: boot the
// real reference runtime (sites/hotel/runtime, unchanged) against the real hotel actions, then attach
// the real core ports (tests/seams/dist/core.js, built from packages/core/src by esbuild).
// It decides nothing. It exposes the pieces on window.__seams and records what the runtime does.
import { boot } from '/runtime/index.js';
import * as runtimeIndex from '/runtime/index.js';
import * as transport from '/runtime/action-transport.js';
import { gate, handOffTo, ledger } from '/js/write-gate.js';

const core = window.ShapeshiftCore;
core.registerCatalog({ announceMinGapMs: 250 });

// What the dialogs say. Different words from the hotel's own dialog, so a test can tell which one it saw.
// noModel: the copy table refuses confirm., consent., review. and hold. keys without it (D-92).
const SITE_COPY = {
  'confirm.hold_room.heading': { text: 'Hold this room?', noModel: true },
  'confirm.hold_room.accept': { text: 'Yes, hold it', noModel: true },
  'confirm.hold_room.decline': { text: 'Not now', noModel: true },
  'confirm.book_room.heading': { text: 'Book this room?', noModel: true },
  'confirm.book_room.accept': { text: 'Yes, book it', noModel: true },
  'confirm.book_room.decline': { text: 'No, go back', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.stay': { text: 'Stay', noModel: true },
};
const reviewDetails = (item) => ({
  'review.room': String(item.arguments.room ?? ''),
  'review.stay': `${item.arguments.checkIn ?? ''}, ${item.arguments.nights ?? ''} nights`,
});

const seams = {
  core,
  gate,
  ledger,
  vault: core.createVault(),
  runtimeExports: Object.keys(runtimeIndex).sort(),
  transportTypes: Object.fromEntries(Object.entries(transport).map(([name, value]) => [name, typeof value])),
  /** Calls the runtime made, in order: its confirmation, and the start of each action's own code. */
  log: [],
  /** The actions the runtime asked our onActionConfirm about and the visitor accepted (hand-off 1, onConfirmed). */
  confirmed: [],
  booted: null,
  engine: null,
  ports: null,
  /** Holds in the hotel's demo store that stand: it keeps a released hold, marked `released` (localStorage, never names). */
  holdCount() {
    const state = JSON.parse(localStorage.getItem('seabreeze.demo.v1') ?? '{"holds":{}}');
    return Object.values(state.holds).filter((hold) => hold.state !== 'released').length;
  },
  bookingCount() {
    const state = JSON.parse(localStorage.getItem('seabreeze.demo.v1') ?? '{"bookings":{}}');
    return Object.keys(state.bookings).length;
  },
  /** Attach the ports as a site page would, then hand the site's write gate over (D-47). */
  attach(over = {}) {
    const built = core.buildCopyTable({ ...core.en, ...SITE_COPY });
    if (!built.ok) throw new Error('copy table invalid');
    const copy = core.createCopyText(built.table, { names: {}, locked: {} }, 'en-IN');
    seams.ports = core.attachRuntime(seams.booted, {
      copy,
      reviewDetails,
      vault: seams.vault,
      onConfirmed: (items) => {
        seams.confirmed.push(items.map((i) => i.action));
        gate.approved(items);
      },
      ...over,
    });
    handOffTo(seams.ports);
    return Object.keys(seams.ports).sort();
  },
};
window.__seams = seams;

// A spy at the runtime's own seam: it notes when the runtime asks for confirmation and when it starts
// an action's code (with the sly_data keys that code received), and changes nothing else.
function spyOnExecute(engine) {
  const run = engine.actions.execute.bind(engine.actions);
  engine.actions.execute = (plan, confirm, invocationId) =>
    run(
      plan.map((item) => ({
        ...item,
        entry: {
          ...item.entry,
          execute: (args, ctx) => {
            seams.log.push({ type: 'execute', action: item.entry.name, slyKeys: Object.keys(ctx?.slyData ?? {}).sort() });
            return item.entry.execute(args, ctx);
          },
        },
      })),
      (items) => {
        seams.log.push({
          type: 'confirm',
          actions: items.map((i) => `${i.action}:${i.effect}`),
          itemKeys: Object.keys(items[0] ?? {}).sort(),
          origin: items[0]?.origin,
        });
        return confirm(items);
      },
      invocationId,
    );
}

seams.ready = (async () => {
  const siteBase = `${location.origin}/`;
  seams.booted = await boot('#agent-app', {
    originUrl: siteBase,
    sandboxWorkerUrl: `${siteBase}runtime/sandbox-worker.js`,
  });
  seams.engine = seams.booted.engine;
  spyOnExecute(seams.engine);
})();
