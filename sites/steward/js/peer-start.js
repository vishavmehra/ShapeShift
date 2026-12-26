// Starts the "From <site>" screen and the partner window prompt once the runtime has booted (flows S-30, S-31).
// It loads the engine on its own, after the chat is ready, so a slow or missing engine never delays the chat: any
// failure returns null and the chat shows every answer as the runtime always did. It changes two things on the
// runtime, both ours to set: the action-window prompt (core's `installWindowPort`) and a count of open consent cards
// around `engine.onConsent`, so a visitor reading a card is not taken for a silent peer. It adds no seam of its own.
import { capturePeerTurns } from "./peer-capture.js";
import { currentNeeds } from "./needs.js";
import { getJson, loadEngine } from "./peer-bundle.js";
import { frontPrompt } from "./prompt-label.js";
import { createPeerScreens, familyOf, modeOf, runtimeChat } from "./peer-screens.js";

/** The region's elements (src/assistant-section.js), or null when the page has none. */
function regionOf(doc) {
  const [section, label, root, links, note, language] = ["#peer-region", "#peer-region-label", "#peer-screen", "#peer-links", "#peer-links-note", "#peer-language-note"].map((id) => doc.querySelector(id));
  return section && label && root && links && note && language ? { section, label, root, links, note, language } : null;
}

/**
 * @param booted                 what the runtime's boot() resolved with ({ engine, trace })
 * @param site                   what loadSite() builds
 * @param setActionWindowPrompt  from runtime/action-transport.js: only a site may import it (core imports no runtime)
 * @returns { screens, stop() } or null when the engine did not start
 */
export async function startPeerScreens({ booted, site, setActionWindowPrompt, doc = document }) {
  const region = regionOf(doc);
  if (region === null) return null;
  // Listen from the start: the engine takes a moment to load (longer in some browsers), and an answer that ends before
  // it is ready must still get its screen. Turns wait here, in memory only, and are dropped if the engine never loads.
  const waiting = [];
  let draw = (ended) => void waiting.push(ended);
  const capture = capturePeerTurns(booted.trace, (ended) => draw(ended));
  const loaded = await loadEngine({ site, doc, root: region.root });
  if (!loaded.ok) {
    capture.stop();
    console.warn("Answers stay in the chat:", loaded.detail);
    return null;
  }
  const { core } = loaded;
  const engine = booted.engine;
  const status = doc.querySelector("#assistant-status");
  // A consent card in the chat is the visitor deciding, not a peer going quiet: the turn port's clock waits for it.
  const gauge = core.createAskGauge();
  const asked = engine.onConsent;
  engine.onConsent = (info) => gauge.track(() => asked(info));
  // A turn the port lets go keeps running in the runtime (no cancel seam): whatever it proposes later is never drawn.
  // T-645: the front agent's prompt label for the ss.turn span. VERIFY IN SHAPESHIFT-BUNDLE: createTurnPort takes `prompt` (ports/turn-port.ts) but it only reaches a span through `spans`, which this page does not pass yet, so it is inert until it does.
  const prompt = await frontPrompt(getJson, new URL("../prompt-versions.json", import.meta.url).href);
  const turn = core.createTurnPort({ engine, gauge, onAbandon: () => capture.dropOpen(), ...(prompt === undefined ? {} : { prompt }) });
  const screens = createPeerScreens({ core, engine: loaded, site, region, status, turn, chat: runtimeChat(doc), doc });
  draw = (ended) => void screens.showTurn(ended);
  for (const ended of waiting.splice(0)) draw(ended);

  // The partner window prompt: a catalog dialog, the window opened by the visitor's click, one family word at most.
  // The dialog element is made now so the look can be set on it (it lives outside the screen's root).
  const dialog = doc.createElement("ss-dialog-presenter");
  doc.body.append(dialog);
  const look = () => {
    const mode = modeOf(site.prefs);
    core.applyTokens(dialog, mode, core.deriveFor(mode, currentNeeds(), site.settings.locale));
  };
  look();
  const peers = new Map(site.peers.peers.map((p) => [new URL(p.origin).origin, site.name(p.nameId)]));
  const windowPort = core.installWindowPort({ setPrompt: setActionWindowPrompt, copy: loaded.copy, peers, preset: () => familyOf(site.prefs) });

  // home.js saves the choice on the same radios. Which of the two handlers runs first is not known, so this one saves it
  // too (the same closed list, the same storage): both write the same value.
  const radios = [...doc.querySelectorAll('input[name="preset"]')];
  const changed = (event) => {
    if (!event.target.checked) return;
    site.prefs.set(event.target.value);
    look();
    void screens.repaint();
  };
  for (const radio of radios) radio.addEventListener("change", changed);

  return {
    screens,
    stop() {
      capture.stop();
      windowPort.detach();
      for (const radio of radios) radio.removeEventListener("change", changed);
      engine.onConsent = asked;
      dialog.remove();
    },
  };
}
