// Renders the public pages of every site in every language asked for (tools/build-conformance.mjs calls this).
// English is always written. Another language is written only when it is named (--locales=en,hi or SS_PUBLIC_LOCALES), because
// a Hindi page must not be served before the engine shows Hindi and the English pages stop saying "Only English is available".
// Everything here is read from files in this repository: the site's own layout, its copy tables (copy/<locale>.json for the
// header and footer, copy/public.<locale>.json for the page) and the measured data. A missing copy key stops the build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCALES, moreSection, page, pageFile } from './public-pages.mjs';
import { accessibilitySections, conformanceSections, licenceSections, privacySections } from './sections.mjs';

export const SITES = ['hotel', 'taxi'];
export const DEFAULT_LOCALES = ['en'];

/** 'en,hi' -> ['en', 'hi']. English is always first, an unknown language is an error, not a silent skip. */
export function parseLocales(text) {
  const wanted = String(text ?? '').split(',').map((l) => l.trim()).filter(Boolean);
  for (const l of wanted) if (!(l in LOCALES)) throw new Error(`unknown language "${l}": expected ${Object.keys(LOCALES).join(', ')}`);
  return ['en', ...new Set(wanted.filter((l) => l !== 'en'))];
}

/** The Hindi tables say who reviewed them. "pending" means a machine drafted them and no fluent reader has checked. */
export const reviewState = (table) => (table.meta?.reviewedBy === 'pending' ? 'pending' : 'reviewed');

/**
 * @returns {Promise<Record<string, string>>} file path (relative to root) -> page text
 */
export async function renderPublic(d, { root, locales = DEFAULT_LOCALES, sites = SITES }) {
  const at = (path) => join(root, path);
  const readJson = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
  const third = readJson('sites/hotel/data/third-party.json');
  const publicTable = (site, locale) => ({ ...readJson(`sites/hotel/copy/public.${locale}.json`), ...(site === 'hotel' ? {} : readJson(`sites/${site}/copy/public.${locale}.json`)) });
  const hindi = locales.includes('hi') ? reviewState(publicTable('hotel', 'hi')) : 'none';
  const out = {};
  for (const site of sites) {
    const { layout } = await import(pathToFileURL(at(`sites/${site}/src/layout.js`)));
    const { loadContext } = await import(pathToFileURL(at(`sites/${site}/src/context.js`)));
    const { makeCopy } = await import(pathToFileURL(at(`sites/${site}/js/copy.js`)));
    const net = readdirSync(at(`sites/${site}`)).find((f) => f.endsWith('.network.json'));
    for (const locale of locales) {
      const table = publicTable(site, locale);
      const c = { ...makeCopy(table), locale };
      const ctx = chromeContext(loadContext(), makeCopy, locale, existsSync(at(`sites/${site}/copy/${locale}.json`)) ? readJson(`sites/${site}/copy/${locale}.json`) : null);
      const notice = locale !== 'en' && reviewState(table) === 'pending' ? c.t('page.unreviewed') : null;
      const make = (base, title, sections, stamp) => {
        const file = `${base}.html`;
        out[`sites/${site}/${pageFile(base, locale)}`] = page({ layout, ctx, t: c.t, file, title, stamp, sections, more: moreSection(c.t, { base, locale, locales }), locale, locales, notice });
      };
      make('conformance', 'conf', conformanceSections(c, d, net), c.t('conf.stamp', { P1: d.generated }));
      make('accessibility', 'acc', accessibilitySections(hindi), c.t('acc.stamp', { P1: d.generated }));
      make('licenses', 'lic', licenceSections(c, third), c.t('lic.stamp', { P1: d.generated }));
      make('privacy', 'privacy', privacySections());
    }
  }
  return out;
}

/** The site's own header and footer in the page's language. English is the context as the site makes it. */
function chromeContext(ctx, makeCopy, locale, chrome) {
  if (locale === 'en') return ctx;
  if (!chrome) throw new Error(`no copy/${locale}.json for this site: its header and footer cannot be written in ${locale}`);
  const { t, tn } = makeCopy(chrome);
  const pick = (entry) => entry[locale] ?? entry.en;
  return { ...ctx, copy: chrome, t, tn, name: (id) => pick(ctx.glossary.names[id]), term: (id) => pick(ctx.glossary.locked[id]) };
}
