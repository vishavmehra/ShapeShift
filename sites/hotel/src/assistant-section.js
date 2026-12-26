// The assistant's mount on the home page (skill templates/assistant-section.html). The ids and the
// data-ns-slot elements are the ones js/assistant.js and the runtime expect. The settings slot sits inside a
// native <details>, which the runtime takes as the drawer (ui.js: a theme may wrap the empty slot), so the key
// settings open above the chat and the summary is this site's own copy.
import { esc } from "./layout.js";

export function assistantSection(ctx) {
  const { t } = ctx;
  return `<section id="assistant" class="assistant" aria-labelledby="assistant-heading">
<h2 id="assistant-heading">${esc(t("assistant.title"))}</h2>
<p>${esc(t("assistant.intro"))}</p>
<p class="assistant-note">${esc(t("assistant.note"))} <a href="privacy.html">${esc(t("assistant.note.privacy"))}</a></p>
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
</section>`;
}
