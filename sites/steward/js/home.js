// The presentation choice on the home page: marks the saved choice, saves a change for this tab and says
// in words what a listed site would be told. The label comes from js/prefs.js; no string lives here.
import { loadSite } from "./site.js";

function describe(site) {
  const label = site.prefs.label();
  return label ? site.t("prefs.preview.tag", { P1: label }) : site.t("prefs.preview.none");
}

async function start() {
  const status = document.querySelector("#prefs-status");
  const radios = [...document.querySelectorAll('input[name="preset"]')];
  if (!status || radios.length === 0) return;
  try {
    const site = await loadSite();
    for (const radio of radios) radio.checked = radio.value === site.prefs.get();
    status.textContent = describe(site);
    for (const radio of radios) {
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        site.prefs.set(radio.value);
        // Said once, politely, in the status line (WCAG 4.1.3). Focus stays on the radio.
        status.textContent = `${site.t("prefs.saved")} ${describe(site)}`;
      });
    }
  } catch (error) {
    // The page keeps working: the choice then stays at "tell sites nothing", the safe default.
    console.error("Could not load the presentation choice", error);
  }
}

if (typeof window !== "undefined") await start();
