// The mode chooser on the home page: three buttons, one per way to book. js/shaped.js shows it
// (it is hidden until the script runs, so a visitor without scripts is never offered a dead button)
// and starts SHAPESHIFT's Site mode when one is pressed. The names and hints are the core's own mode.* copy
// (packages/core/src/copy/en.json): one source for what a mode is called, so the chooser and the engine never
// disagree. The page is generated, so the words are read at build time and the page ships them as text.
import { readFileSync } from "node:fs";
import { esc } from "./layout.js";

const core = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/en.json", import.meta.url), "utf8"));
const words = (key) => {
  const entry = core[key];
  if (!entry?.text) throw new Error(`core copy has no ${key}: the chooser cannot name a mode`);
  return entry.text;
};

/** data-shaped-mode value (the engine's preset id), core copy stem. */
const MODES = [
  ["lean", "mode.lean"],
  ["large-simple", "mode.large_simple"],
  ["one-step", "mode.one_step"],
];

export function shapedSection(ctx) {
  const { t } = ctx;
  const items = MODES.map(
    ([mode, key]) => `<li>
<button class="btn" type="button" data-shaped-mode="${mode}" aria-describedby="shaped-${mode}-hint">${esc(words(`${key}.name`))}</button>
<span class="hint" id="shaped-${mode}-hint">${esc(words(`${key}.hint`))}</span>
</li>`,
  ).join("\n");
  return `<section id="shaped" class="shaped" aria-labelledby="shaped-h" hidden>
<h2 id="shaped-h">${esc(t("shaped.title"))}</h2>
<p>${esc(t("shaped.intro"))}</p>
<ul class="plain shaped-modes">
${items}
</ul>
<p id="shaped-status" role="status" data-unavailable="${esc(t("shaped.status.unavailable"))}"></p>
</section>`;
}
