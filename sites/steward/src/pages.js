// The two pages: home (choice, assistant, listed sites, how it works) and what is shared.
import { esc, layout } from "./layout.js";
import { assistantSection } from "./assistant-section.js";

/** "large-simple" -> "largeSimple", the copy keys' spelling (copy keys hold no hyphen). */
const keyOf = (id) => id.replace(/-(\w)/g, (_, c) => c.toUpperCase());

function presetChoices(ctx) {
  return ctx.settings.presets
    .map((id) => {
      const key = keyOf(id);
      return `<div class="choice">
<input type="radio" id="preset-${id}" name="preset" value="${id}" aria-describedby="preset-${id}-hint"${id === "none" ? " checked" : ""}>
<label for="preset-${id}">${esc(ctx.t(`prefs.${key}.label`))}</label>
<p class="hint" id="preset-${id}-hint">${esc(ctx.t(`prefs.${key}.hint`))}</p>
</div>`;
    })
    .join("\n");
}

function siteList(ctx) {
  const items = ctx.sites
    .map(
      (site) => `<li>
<h3>${esc(ctx.name(site.nameId))}</h3>
<p>${esc(ctx.t(`sites.${site.id}.offers`))}</p>
<p><a href="${esc(site.origin)}/">${esc(ctx.t("sites.open", { P1: ctx.name(site.nameId) }))}</a></p>
</li>`,
    )
    .join("\n");
  return `<ul class="ledger">\n${items}\n</ul>`;
}

export function home(ctx) {
  const { t } = ctx;
  const main = `<section class="intro">
<h1>${esc(t("home.h1"))}</h1>
<p class="lede">${esc(t("home.lede"))}</p>
</section>
<section id="prefs" class="panel" aria-labelledby="prefs-h">
<h2 id="prefs-h">${esc(t("prefs.title"))}</h2>
<p id="prefs-intro">${esc(t("prefs.intro"))}</p>
<fieldset class="prefs" aria-describedby="prefs-intro">
<legend>${esc(t("prefs.legend"))}</legend>
${presetChoices(ctx)}
</fieldset>
<p id="prefs-status" class="result" role="status">${esc(t("prefs.preview.none"))}</p>
</section>
${assistantSection(ctx)}
<section id="sites" aria-labelledby="sites-h">
<h2 id="sites-h">${esc(t("sites.title"))}</h2>
<p>${esc(t("sites.intro"))}</p>
${siteList(ctx)}
</section>
<section aria-labelledby="how-h">
<h2 id="how-h">${esc(t("how.title"))}</h2>
<ol class="steps">
<li>${esc(t("how.step1"))}</li>
<li>${esc(t("how.step2"))}</li>
<li>${esc(t("how.step3"))}</li>
</ol>
</section>`;
  return layout(ctx, {
    file: "index.html",
    title: t("title.home"),
    page: "home",
    script: ["home", "assistant", "profile-strip"],
    styles: ["assistant"],
    strip: true,
    main,
  });
}

export function privacy(ctx) {
  const { t } = ctx;
  const never = [1, 2, 3].map((n) => `<li>${esc(t(`privacy.never.${n}`))}</li>`).join("\n");
  const main = `<h1>${esc(t("privacy.h1"))}</h1>
<p class="lede">${esc(t("privacy.lede"))}</p>
<section aria-labelledby="never-h">
<h2 id="never-h">${esc(t("privacy.never.title"))}</h2>
<ul class="plain">
${never}
</ul>
</section>
<section aria-labelledby="one-h">
<h2 id="one-h">${esc(t("privacy.one.title"))}</h2>
<p>${esc(t("privacy.one.text"))}</p>
</section>
<section aria-labelledby="see-h">
<h2 id="see-h">${esc(t("privacy.see.title"))}</h2>
<p>${esc(t("privacy.see.text"))}</p>
</section>
<section aria-labelledby="also-h">
<h2 id="also-h">${esc(t("privacy.also.title"))}</h2>
<p>${esc(t("privacy.also.text"))}</p>
</section>
<section aria-labelledby="ask-h">
<h2 id="ask-h">${esc(t("privacy.ask.title"))}</h2>
<p>${esc(t("privacy.ask.text"))}</p>
<p>${esc(t("privacy.ask.own"))}</p>
</section>
<section aria-labelledby="cookie-h">
<h2 id="cookie-h">${esc(t("privacy.cookie.title"))}</h2>
<p>${esc(t("privacy.cookie.text"))}</p>
</section>
<section aria-labelledby="device-h">
<h2 id="device-h">${esc(t("privacy.device.title"))}</h2>
<p>${esc(t("privacy.device.text"))}</p>
</section>
<section aria-labelledby="book-h">
<h2 id="book-h">${esc(t("privacy.book.title"))}</h2>
<p>${esc(t("privacy.book.text"))}</p>
</section>
<section aria-labelledby="kept-h">
<h2 id="kept-h">${esc(t("privacy.kept.title"))}</h2>
<p>${esc(t("privacy.kept.text"))}</p>
</section>
<p><a href="index.html">${esc(t("privacy.back"))}</a></p>`;
  return layout(ctx, { file: "privacy.html", title: t("title.privacy"), page: "privacy", main });
}
