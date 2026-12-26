// Renders the public pages (conformance, accessibility, licences, privacy) for tools/build-conformance.mjs.
// Every visible string is a key of the site's copy/public.en.json; this file holds structure only. Pages are made with
// the site's own layout(), so the header, navigation and footer are the site's. No script, no inline style, no URL
// is built from visitor input: the only dynamic parts are numbers and names read from files in this repository.

export const esc = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const slug = (key) => key.replace(/[^a-z0-9]+/gi, '-');

/**
 * The languages the pages can be written in. A page in another language is written beside the English one with the suffix
 * (conformance.hi.html), so every relative address on it (css/, index.html, runtime/) stays the same.
 */
export const LOCALES = { en: { tag: 'en-IN', suffix: '' }, hi: { tag: 'hi-IN', suffix: '.hi' } };
export const pageFile = (base, locale = 'en') => `${base}${LOCALES[locale].suffix}.html`;

/** Text that is English by nature (a WCAG criterion name, a model's feature) on a page in another language: marked so a reader says it as English. */
export const foreign = (locale, text) => (locale === 'en' ? text : { text, lang: 'en' });

/** A table: caption, header cells, rows of cells. A cell is text, or { code }, { href, text } or { text, lang }. The first cell of a row is its header. */
export function table(caption, head, rows) {
  const cell = (c) => {
    if (typeof c === 'object' && c.href) return `<a href="${esc(c.href)}">${esc(c.text)}</a>`;
    if (typeof c === 'object' && c.code !== undefined) return `<code>${esc(c.code)}</code>`;
    if (typeof c === 'object' && c.lang) return `<span lang="${esc(c.lang)}">${esc(c.text)}</span>`;
    return esc(c);
  };
  const body = rows.map(([first, ...rest]) => `<tr><th scope="row">${cell(first)}</th>${rest.map((c) => `<td class="num">${cell(c)}</td>`).join('')}</tr>`);
  return `<table>\n<caption>${esc(caption)}</caption>\n<thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>\n<tbody>\n${body.join('\n')}\n</tbody>\n</table>`;
}

/** Name and value pairs (the runtime files and their hashes): a description list reads well at 320 px and with a screen reader. */
export function hashList(pairs) {
  return `<dl class="hashes">\n${pairs.map(([name, href, hash]) => `<dt><a href="${esc(href)}">${esc(name)}</a></dt>\n<dd><code>${esc(hash)}</code></dd>`).join('\n')}\n</dl>`;
}

/**
 * Blocks: ['p', key, params] | ['ul', [key]] | ['links', [[href, text]]] | ['note', key] | ['raw', html] | ['h3', key]
 * A section is { h: key, blocks } and is a labelled <section> with an h2.
 */
function block(t, b) {
  const [kind, a, params] = b;
  if (kind === 'p') return `<p>${esc(t(a, params))}</p>`;
  if (kind === 'note') return `<p class="notice">${esc(t(a, params))}</p>`;
  if (kind === 'h3') return `<h3>${esc(t(a))}</h3>`;
  if (kind === 'ul') return `<ul class="plain">${a.map((k) => `<li>${esc(t(k))}</li>`).join('')}</ul>`;
  if (kind === 'links') return `<ul class="plain">${a.map(([href, text]) => `<li><a href="${esc(href)}">${esc(text)}</a></li>`).join('')}</ul>`;
  if (kind === 'raw') return a;
  throw new Error(`unknown block ${kind}`);
}

export function renderSections(t, sections) {
  return sections
    .map(({ h, blocks }) => `<section aria-labelledby="h-${slug(h)}">\n<h2 id="h-${slug(h)}">${esc(t(h))}</h2>\n${blocks.map((b) => block(t, b)).join('\n')}\n</section>`)
    .join('\n');
}

const LINKS = [['more.conformance', 'conformance'], ['more.accessibility', 'accessibility'], ['more.privacy', 'privacy'], ['more.licenses', 'licenses']];

/**
 * The links at the foot of every public page, except the page itself, then a link to the same page in each other language that is
 * being written. All are on the same site: a page may not link to another origin. There is no Hindi home page, so "home" is always English.
 * @param base    the page without its suffix: 'conformance'
 * @param locales the languages written in this run: ['en'] or ['en', 'hi']
 */
export function moreSection(t, { base, locale = 'en', locales = ['en'] }) {
  const link = (href, text, lang) => `<li><a href="${esc(href)}"${lang ? ` lang="${lang}" hreflang="${lang}"` : ''}>${esc(text)}</a></li>`;
  const items = [link('index.html', t('more.home'))];
  for (const [key, name] of LINKS) if (name !== base) items.push(link(pageFile(name, locale), t(key)));
  for (const other of locales) if (other !== locale) items.push(link(pageFile(base, other), t(`more.lang.${other}`), other));
  return `<section class="more" aria-labelledby="h-more">\n<h2 id="h-more">${esc(t('more.h'))}</h2>\n<ul class="plain">${items.join('')}</ul>\n</section>`;
}

/**
 * One finished page. `layout` and `ctx` are the site's own (sites/<site>/src). `file` is the English file name: the layout uses it to
 * mark the current page in its navigation, which always points at the English pages.
 * `notice` is a sentence shown under the lede (the Hindi pages say their text is not reviewed); `locales` makes the page name its siblings
 * in the head, so a search engine and a browser can offer the other language.
 */
export function page({ layout, ctx, t, file, title, stamp, sections, more, locale = 'en', locales = ['en'], notice = null }) {
  const lede = `<p class="lede">${esc(t(`${title}.lede`))}</p>`;
  const main = `<div class="public">\n<h1>${esc(t(`${title}.h1`))}</h1>\n${lede}${notice ? `\n<p class="notice">${esc(notice)}</p>` : ''}${stamp ? `\n<p class="stamp">${esc(stamp)}</p>` : ''}\n${renderSections(t, sections)}\n${more}\n</div>`;
  let html = layout(ctx, { file, title: t(`${title}.title`), page: title, styles: ['public'], main });
  if (locale !== 'en') html = swap(html, '<html lang="en-IN">', `<html lang="${LOCALES[locale].tag}">`);
  if (locales.length > 1) {
    const base = file.replace(/\.html$/, '');
    const alternates = locales.map((l) => `<link rel="alternate" hreflang="${l}" href="${esc(pageFile(base, l))}">`).join('\n');
    html = swap(html, '</head>', `${alternates}\n</head>`);
  }
  return html;
}

/** Replace one marker the site's layout writes; stop if the layout no longer has it, so a page never goes out with the wrong language. */
function swap(html, marker, replacement) {
  if (!html.includes(marker)) throw new Error(`the site layout has no ${marker}: public-pages.mjs cannot set the page language`);
  return html.replace(marker, replacement);
}
