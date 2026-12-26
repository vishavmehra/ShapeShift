// The "From <site>" screen (flows S-30, S-40; decisions D-132, D-149). A listed site's answer arrives as a CRUSE
// presentation. The CRUSE mapper turns it into a string-free ScreenPlan, the compile gate and the audit check it
// like any live screen (TB-2), and the surface shows it in the visitor's chosen form. The words on it are the
// peer's, set as text; the plan holds copy keys only (R4). Pressing an option sends that one choice back as one
// new turn, the way the runtime's own choice widget does, and a second press while it is open sends nothing (D-115).
// Nothing here calls a model on a tap of its own: the turn is the Steward's, asked about before every contact (SEC-17).
// The engine and the runtime come in as arguments, so Node tests drive this with fakes and the real TraceBus.
import { markForeign } from "./language.js";
import { currentNeeds } from "./needs.js";
import { mergeProposals } from "./peer-capture.js";

/** The one step id every peer screen carries (the plan hash needs a label; it names no flow step, D-149). */
export const PEER_STEP = "peer";
/** The three presentations the mapper knows: the Steward's "none" shows the compact one and shares nothing. */
const MODE_OF = { none: "lean", lean: "lean", "large-simple": "large-simple", "one-step": "one-step" };

/** The presentation (lean, large-simple or one-step) the visitor's saved choice shows. */
export const modeOf = (prefs) => MODE_OF[prefs.get()] ?? "lean";
/** The family word a window or link may carry: nothing when the visitor shares nothing (privacy §10C). */
export const familyOf = (prefs) => (prefs.get() === "none" || !prefs.shared() ? undefined : modeOf(prefs));

/** What the visitor may be shown of an answer's text: no fenced UI block, no tool tags, no agent-to-agent envelope. */
export function visibleAnswer(text) {
  if (typeof text !== "string") return "";
  let out = text.replace(/<\/?tool_(?:response|call)>/gi, "").replace(/```cruse-ui[\s\S]*?```/gi, "");
  const open = out.search(/```cruse-ui/i);
  if (open >= 0) out = out.slice(0, open);
  out = out.trim();
  return /"Mode"\s*:/.test(out) ? "" : out;
}

/**
 * The runtime's chat, from the page: a bubble per message and the input held while our turn runs, so the visitor's
 * own message cannot start a second turn beside it (the runtime has no turn mutex).
 */
export function runtimeChat(doc) {
  // VERIFY IN RUNTIME: the chat log is #ns-msgs, a bubble is div.ns-msg.user|bot, the input is #ns-input and Send is #ns-send (ui.js:1531, assistant.js)
  return {
    say(role, text) {
      const log = doc.querySelector("#ns-msgs");
      if (!log || text === "") return;
      const bubble = doc.createElement("div");
      bubble.className = `ns-msg ${role}`;
      bubble.textContent = text;
      log.append(bubble);
      log.scrollTop = log.scrollHeight;
    },
    hold(on) {
      for (const el of doc.querySelectorAll("#ns-input, #ns-send")) el.disabled = on;
      // Disabling the focused input drops focus to the body: give it back when the input can be used again.
      if (!on && (doc.activeElement === null || doc.activeElement === doc.body)) doc.querySelector("#ns-input")?.focus();
    },
  };
}

/**
 * @param core      the bundle's exports (shapeshift/shapeshift.js)
 * @param engine    what loadEngine() returned: { table, copy, surface, allow, version }
 * @param site      what loadSite() builds ({ t, name, peers, prefs, settings })
 * @param region    { section, label, root, links, note, language }: the elements of the region (src/assistant-section.js)
 * @param status    the polite status line (#assistant-status): its text is set, never appended
 * @param turn      the turn port: run(text, { interaction }, { onSlow }) -> { status, result }
 * @param chat      runtimeChat(doc)
 * @param doc       the page
 * @returns { showTurn(ended), repaint(), choose(id), held() }
 */
export function createPeerScreens({ core, engine, site, region, status, turn, chat, doc }) {
  const raw = (key) => engine.table.entries.get(key).text;
  const join = { field: raw("peer.join.field"), option: raw("peer.join.option") };
  const hostName = new Map(
    [...site.peers.peers.map((p) => [p.origin, p.nameId]), [site.peers.self, "steward"]].map(([origin, id]) => [new URL(origin).host, site.name(id)]),
  );
  const nameOf = (host) => hostName.get(host) ?? "";
  const selfHost = new URL(site.peers.self).host;
  const shownName = (merged) => (merged.name === "" ? (merged.hosts[0] ?? "") : merged.name);
  const say = (key, params) => {
    status.textContent = site.t(key, params);
  };

  let generation = 0; // a newer screen replaces one still being audited
  let held = null; // { merged, turnId, mapped }: what the visitor is looking at
  let shown = 0; // new answers committed so far
  let refused = 0; // answers that could not be shown
  let busy = false; // a choice is on its way: the next press does nothing
  let queue = Promise.resolve(); // screens are drawn one at a time, in the order the turns ended; never rejects

  /**
   * Map, check, audit and show one merged answer. True when it is on the page, or a newer one took its place;
   * false when it was refused (the previous screen stays). `again` draws the held answer in a changed look.
   */
  async function draw(merged, turnId, again) {
    const gen = (generation += 1);
    const mode = modeOf(site.prefs);
    const derived = core.deriveFor(mode, currentNeeds(), site.settings.locale);
    const mapped = core.mapPeer(
      { origin: merged.hosts[0] ?? "", name: merged.name, presentation: merged.presentation },
      { catalog: engine.version, class: derived.classId, step: PEER_STEP, join },
    );
    // No FlowGraph owns this screen, so the compile gate runs here with the peer's one fixed output schema (cruse-ports-ask §4).
    const checked = core.checkPlan(mapped.plan, core.validators.plan, {
      catalog: engine.allow,
      bindings: core.peerBindingContext(),
      commitment: { step: undefined, routeOf: core.D34_ROUTE },
      copy: engine.table.entries,
      originalFields: [],
    });
    if (!checked.ok) return false;
    const data = core.createDataStore();
    data.put("peer", mapped.data);
    const before = doc.activeElement;
    core.applyTokens(engine.surface.root, mode, derived);
    region.section.hidden = false;
    try {
      await engine.surface.show(checked.value, {
        text: engine.copy,
        data,
        vault: { reveal: () => undefined },
        derived,
        plain: core.MODE_PLAIN[mode],
        answers: {},
        isCurrent: () => gen === generation,
        // A press is read by `choose` below: the shell's tap reader drops a card with no field (no `data-ss-field`).
        onTap: async () => false,
      });
    } catch {
      if (held === null) region.section.hidden = true;
      return false;
    }
    if (gen !== generation) return true;
    held = { merged, turnId, mapped };
    if (!again) shown += 1;
    region.label.textContent = site.t("peer.region", { P1: shownName(merged) });
    // The peer's words are shown as it wrote them; one in another language than this page gets a note, never a translation.
    const foreign = markForeign(region.root, site.settings.locale);
    region.language.textContent = foreign ? site.t("peer.language.note") : "";
    region.language.hidden = !foreign;
    showLinks(merged);
    // A change of look must not take the visitor out of the form they are using (WCAG 3.2.2); the commit moved focus to the h1.
    if (again && before && before !== doc.body && before.isConnected && !region.root.contains(before)) before.focus();
    return true;
  }

  /** One native link per site that answered, to the site's own page, carrying only the family word the visitor shares. */
  function showLinks(merged) {
    const family = familyOf(site.prefs);
    const items = site.peers.peers
      .filter((p) => merged.hosts.includes(new URL(p.origin).host))
      .map((p) => {
        const li = doc.createElement("li");
        const a = doc.createElement("a");
        a.href = core.withPreset(`${p.origin}/`, family);
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = site.t("sites.open", { P1: site.name(p.nameId) });
        li.append(a);
        return li;
      });
    region.links.replaceChildren(...items);
    region.note.textContent = family === undefined || items.length === 0 ? "" : site.t("peer.links.preset", { P1: family });
  }

  const drawQueued = (merged, turnId, again) => {
    const run = queue.then(async () => {
      let ok = false;
      try {
        ok = await draw(merged, turnId, again);
      } catch {
        ok = false; // the chat still shows the answer
      }
      if (!ok) {
        refused += 1;
        say("peer.status.refused", { P1: shownName(merged) });
      }
    });
    queue = run;
    return run;
  };

  /**
   * A turn ended with answers from listed sites: draw them, one after the other. What the Steward's own agents
   * proposed (usually the peers' answers worded again) stays in the chat only: this screen is the sites' own words.
   */
  const showTurn = (ended) => {
    const parts = ended.parts.filter((part) => part.origin !== selfHost);
    return parts.length === 0 ? Promise.resolve() : drawQueued(mergeProposals(parts, nameOf, site.t("peer.region.join")), ended.id, false);
  };

  /** The visitor pressed an option. Exactly one turn, and none while one is open. */
  async function choose(id) {
    if (busy || held === null) return;
    const option = held.mapped.data.options.find((o) => o.id === id);
    if (option === undefined) return;
    busy = true;
    const { mapped, turnId, merged } = held;
    const before = { shown, refused };
    const reply = core.choiceReply(option, { prefix: raw("peer.choose.reply"), sep: raw("peer.join.field") });
    say("peer.status.sending", { P1: shownName(merged) });
    chat.say("user", reply);
    chat.hold(true);
    try {
      // VERIFY IN RUNTIME: streamTurn(text, { interaction: { turnId, componentId, kind: "choice", value } }) is how ui.js's own choice widget answers (ui.js:661, cruse.js)
      const interaction = mapped.choiceComponent === undefined ? undefined : { turnId, componentId: mapped.choiceComponent, kind: "choice", value: core.choiceValue(option) };
      const outcome = await turn.run(reply, interaction === undefined ? {} : { interaction }, { onSlow: () => say("peer.status.slow") });
      await queue; // the answer's screen is drawn when the turn's trace ends, a little before this resolves
      if (outcome.status === "completed") {
        chat.say("bot", visibleAnswer(outcome.result?.text));
        if (refused !== before.refused) return; // the status already says the answer is in the chat
        if (shown === before.shown) say("peer.status.noScreen");
        else status.textContent = "";
      } else if (outcome.status === "abandoned") {
        say("peer.status.abandoned", { P1: shownName(merged) });
      } else {
        say("peer.status.failed");
      }
    } finally {
      chat.hold(false);
      busy = false;
    }
  }

  // The catalog's cards and its immediate list both announce a press as `ss-choose` with the option's id.
  region.root.addEventListener("ss-choose", (event) => {
    const value = event.detail?.value;
    if (typeof value === "string" || typeof value === "number") void choose(String(value));
  });

  return {
    showTurn,
    choose,
    held: () => held,
    /** The visitor changed how they like answers shown: draw the answer they are looking at again. */
    repaint: () => (held === null ? Promise.resolve() : drawQueued(held.merged, held.turnId, true)),
  };
}
