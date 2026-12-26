// The assistant's mount on the home page (skill templates/assistant-section.html). The ids and the
// data-ns-slot elements are the ones js/assistant.js and the runtime expect.
import { esc } from "./layout.js";

export function assistantSection(ctx) {
  const { t } = ctx;
  return `<section id="assistant" class="assistant" aria-labelledby="assistant-heading">
<h2 id="assistant-heading">${esc(t("assistant.title"))}</h2>
<p>${esc(t("assistant.intro"))}</p>
<p class="assistant-note">${esc(t("assistant.note"))} <a href="privacy.html">${esc(t("assistant.note.link"))}</a></p>
<p id="assistant-status" role="status">${esc(t("assistant.status.loading"))}</p>
<div id="agent-app">
<div data-ns-slot="header"></div>
<details class="assistant-settings">
<summary><span aria-hidden="true">⚙ </span>${esc(t("assistant.settings.summary"))}</summary>
<div data-ns-slot="settings"></div>
</details>
<div class="assistant-panels">
<div data-ns-slot="chat"></div>
<div data-ns-slot="agents"></div>
</div>
</div>
<div id="assistant-stops" class="assistant-stops" role="status" aria-atomic="false"></div>
<section id="peer-region" class="peer-region" aria-labelledby="peer-region-label" hidden>
<p id="peer-region-label" class="peer-region-label"></p>
<p id="peer-language-note" class="hint" hidden></p>
<div id="peer-screen"></div>
<ul id="peer-links" class="peer-links"></ul>
<p id="peer-links-note" class="hint"></p>
</section>
</section>`;
}
