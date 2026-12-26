// The header strip on every page but the home page (rooms, book, help, ...). Those pages have no mode chooser and run no
// booking steps, so the strip here is the plain native button only (shaped-launcher.js): it takes the visitor to the page
// that has the chooser, named by the slot's `data-ss-chooser` (header-slot contract, scratchpad/integration/b15/header-slot.txt).
// No engine file is requested: nothing here imports the bundle, and the kill switch (`?shapeshift=off`) shows nothing at all.
// The home page loads js/shaped.js instead, which makes the same button and also loads the engine on its first press.
import { chooserTarget, isKilled, mountLauncher } from "./shaped-launcher.js";

const CORE_COPY = "../shapeshift/en.json"; // data (the button's three words), not code

async function start() {
  const slot = document.querySelector("#ss-header-slot");
  const target = chooserTarget(slot?.dataset.ssChooser, location.href);
  if (!slot || !target || document.querySelector("#shaped")) return; // no chooser to go to, or this is the page that has it
  await mountLauncher({
    slot,
    read: async () => {
      const response = await fetch(new URL(CORE_COPY, import.meta.url), { credentials: "same-origin" });
      if (!response.ok) throw new Error("copy file did not load");
      return response.json();
    },
    onPress: async () => {
      location.assign(target); // the page changes; the launcher's "getting ready" stands until it does
      return true;
    },
  });
}

if (!isKilled(location.search)) await start();
