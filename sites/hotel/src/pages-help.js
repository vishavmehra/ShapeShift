// The Help page, linked from the header of every page (design-doc 18: "Help: same place every screen").
// Short answers in plain words; every string is a copy key. The page is an original page: it stands without SHAPESHIFT.
import { HELP_FILE, esc, layout } from "./layout.js";

const items = (list) => list.map((text) => `<li>${esc(text)}</li>`).join("");

export function help(ctx) {
  const { t, hotel } = ctx;
  const steps = [t("help.book.1"), t("help.book.2"), t("help.book.3", { N1: hotel.holdMinutes }), t("help.book.4")];
  const main = `<h1>${esc(t("help.title"))}</h1>
<p class="lede">${esc(t("help.lede", { P1: ctx.name("hotel") }))}</p>
<section aria-labelledby="help-book-h">
<h2 id="help-book-h">${esc(t("help.book.title"))}</h2>
<ol class="plain">${items(steps)}</ol>
</section>
<section aria-labelledby="help-wrong-h">
<h2 id="help-wrong-h">${esc(t("help.wrong.title"))}</h2>
<p>${esc(t("help.wrong.text"))} <a href="find-booking.html">${esc(t("help.wrong.link"))}</a></p>
</section>
<section aria-labelledby="help-easier-h">
<h2 id="help-easier-h">${esc(t("help.easier.title"))}</h2>
<p>${esc(t("help.easier.text"))} <a href="index.html#shaped">${esc(t("help.easier.link"))}</a></p>
</section>
<section aria-labelledby="help-trust-h">
<h2 id="help-trust-h">${esc(t("help.trust.title"))}</h2>
<p>${esc(t("help.trust.text"))}</p>
</section>`;
  return layout(ctx, { file: HELP_FILE, title: t("help.title"), page: "help", main });
}
