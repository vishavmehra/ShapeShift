// Pages that browse the hotel: home, rooms list, one page per room.
import { arch } from "./art.js";
import { assistantSection } from "./assistant-section.js";
import { esc, layout, stayForm } from "./layout.js";
import { shapedSection } from "./shaped-section.js";

const li = (items) => items.map((text) => `<li>${esc(text)}</li>`).join("");

export const breakfastText = (ctx, room) =>
  ({
    included: () => ctx.term("T.breakfastIncluded"),
    extra: () => ctx.t("room.breakfast.extra", { N1: ctx.fmt.money(room.breakfastPerPersonPerDay) }),
    none: () => ctx.t("room.breakfast.none"),
  })[room.breakfast]();

const accessFacts = (ctx, room) => [
  ctx.t(`room.access.floor.${room.floor}`),
  ...room.features.map((feature) => ctx.t(`room.access.${feature}`)),
];
const price = (ctx, room) => ctx.t("step.room.card.price", { N1: ctx.fmt.money(room.pricePerNight) });
const roomFile = (room) => `room-${room.id}.html`;

export function home(ctx) {
  const { t, hotel } = ctx;
  const tiles = ctx.rooms
    .map(
      (room) => `<li class="tile">
${arch(room.id)}
<a href="${roomFile(room)}">${esc(ctx.name(room.id))}</a>
<p class="price">${esc(price(ctx, room))}</p>
</li>`,
    )
    .join("\n");
  const main = `<div class="hero">
<div class="hero-text">
<h1 class="display">${esc(ctx.name("hotel"))}</h1>
<p class="lede">${esc(t("home.lede", { N1: ctx.rooms.length, D1: hotel.checkInFrom, D2: hotel.checkOutBy }))}</p>
<section class="panel" aria-labelledby="search-h">
<h2 id="search-h">${esc(t("home.search.title"))}</h2>
${stayForm(ctx, { button: t("step.search.button") })}
</section>
</div>
${arch("seaview", "arch hero-art")}
</div>
${shapedSection(ctx)}
<section aria-labelledby="rooms-h">
<h2 id="rooms-h">${esc(t("home.rooms.title"))}</h2>
<ul class="tiles">
${tiles}
</ul>
</section>
<section id="policies" aria-labelledby="policies-h">
<h2 id="policies-h">${esc(t("home.policies.title"))}</h2>
<ul class="plain">
${li([
  t("home.policy.times", { D1: hotel.checkInFrom, D2: hotel.checkOutBy }),
  t("home.policy.taxes", { T1: ctx.term("T.taxesIncluded") }),
  t("home.policy.cancel"),
])}
<li>${esc(t("home.policy.find"))} <a href="find-booking.html">${esc(t("home.policy.find.link"))}</a></li>
<li>${esc(t("home.policy.help"))} <a href="help.html">${esc(t("home.policy.help.link"))}</a></li>
</ul>
</section>
${assistantSection(ctx)}`;
  return layout(ctx, {
    file: "index.html",
    title: t("home.title"),
    page: "home",
    script: ["search", "assistant", "shaped"],
    styles: ["assistant", "shaped"],
    main,
  });
}

export function rooms(ctx) {
  const { t } = ctx;
  const items = ctx.rooms
    .map((room) => {
      const facts = [
        ...accessFacts(ctx, room),
        breakfastText(ctx, room),
        t("review.cancellation", { T1: ctx.term(room.cancellation) }),
      ];
      return `<li class="room" data-room="${room.id}">
${arch(room.id)}
<div class="room-body">
<h2 id="${room.id}-h">${esc(ctx.name(room.id))}</h2>
<p>${esc(t(`room.${room.id}.blurb`))}</p>
<ul class="facts">${li(facts)}</ul>
</div>
<div class="room-buy">
<p class="price">${esc(price(ctx, room))}</p>
<p class="stay-total" hidden></p>
<a class="btn" href="${roomFile(room)}" aria-describedby="${room.id}-h">${esc(t("rooms.card.choose", { P1: ctx.name(room.id) }))}</a>
</div>
</li>`;
    })
    .join("\n");
  const main = `<h1>${esc(t("rooms.title"))}</h1>
<p class="lede" id="rooms-summary">${esc(t("rooms.intro"))}</p>
<section class="panel" aria-labelledby="search-h">
<h2 id="search-h">${esc(t("home.search.title"))}</h2>
${stayForm(ctx, { button: t("step.search.button") })}
</section>
<p class="notice" id="no-rooms" hidden></p>
<div id="no-rooms-alts" hidden>
<h2>${esc(t("rooms.none.alt.title"))}</h2>
<ul class="alt-list"></ul>
</div>
<ul class="rooms">
${items}
</ul>`;
  return layout(ctx, { file: "rooms.html", title: t("rooms.title"), page: "rooms", script: "search", main });
}

export function roomPage(ctx, room) {
  const { t } = ctx;
  const name = ctx.name(room.id);
  const about = [
    t("room.fact.maxGuests", { N1: room.maxGuests }),
    breakfastText(ctx, room),
    t("review.cancellation", { T1: ctx.term(room.cancellation) }),
    t("room.fact.cleaning", { N1: ctx.fmt.money(room.cleaningFee) }),
    ctx.term("T.taxesIncluded"),
  ];
  const main = `<p class="back"><a href="rooms.html">${esc(t("room.back"))}</a></p>
<div class="room-head">
${arch(room.id, "arch hero-art")}
<div>
<h1 class="display">${esc(t("step.details.title", { P1: name }))}</h1>
<p class="lede">${esc(t(`room.${room.id}.blurb`))}</p>
<p class="price">${esc(price(ctx, room))}</p>
</div>
</div>
<section aria-labelledby="about-h">
<h2 id="about-h">${esc(t("room.about.title"))}</h2>
<ul class="facts">${li(about)}</ul>
</section>
<section aria-labelledby="access-h">
<h2 id="access-h">${esc(t("room.access.title"))}</h2>
<ul class="facts">${li(accessFacts(ctx, room))}</ul>
</section>
<section class="panel" aria-labelledby="hold-h">
<h2 id="hold-h">${esc(t("room.hold.title"))}</h2>
${stayForm(ctx, { room: room.id, maxGuests: room.maxGuests, button: t("action.hold_room.label") })}
<p class="hint">${esc(t("room.hold.note", { N1: ctx.hotel.holdMinutes }))}</p>
</section>`;
  return layout(ctx, { file: roomFile(room), title: name, page: "room", script: "room", main });
}
