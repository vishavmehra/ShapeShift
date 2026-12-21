// The assistant's mount on the home page (skill templates/assistant-section.html). The ids and the
// data-ns-slot elements are the ones js/assistant.js and the runtime expect.
import { esc } from "./layout.js";

export function assistantSection(ctx) {
  const { t } = ctx;
  return `<section id="assistant" class="assistant" aria-labelledby="assistant-heading">
<h2 id="assistant-heading">${esc(t("assistant.title"))}</h2>
<p>${esc(t("assistant.intro"))}</p>
<p class="assistant-note">${esc(t("assistant.note"))}</p>
<p id="assistant-status" role="status">${esc(t("assistant.status.loading"))}</p>
<div id="agent-app">
<div data-ns-slot="header"></div>
<div class="assistant-panels">
<div data-ns-slot="chat"></div>
<div data-ns-slot="agents"></div>
</div>
<div data-ns-slot="settings"></div>
</div>
</section>`;
}
