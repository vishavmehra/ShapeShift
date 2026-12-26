/**
 * PF-11 and PF-12 (performance.md §9C; assets.md §9D), one visit read two ways: the hotel's home page, then a mode chosen,
 * then the whole booking to its result, never opting in to voice or head.
 *   PF-11  models lazy: no byte of a model, a model runtime or the head module is fetched, and no request reaches the model proxy
 *   PF-12  page weight: transfer before a mode is chosen (hotel, no profile) and up to the first shaped screen (hotel, with a
 *          profile), each against its requests and bytes; 0 bytes of fonts; icons within their budget
 * Bytes are what a CDN would send: gzip level 9 of the file (the test server does not compress). No throttle: bytes do not depend on it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { driveTo, h1Of, watchModel } from '../fault/support/hotel-flow';
import { FIRST_LOAD, FONTS_MAX_BYTES, ICONS_MAX_BYTES, MODEL_BYTES_BEFORE_OPT_IN, MODEL_PATH } from './support/budgets';
import { watchFetched } from './support/page';
import type { Fetched } from './support/page';
import { writeResult } from './support/results';

const sum = (list: readonly Fetched[]): number => list.reduce((n, f) => n + f.bytes, 0);
const FONT = /\.(woff2?|ttf|otf|eot)$/;
/**
 * The test server sends `no-store` on everything, so a file the page asks for twice (the engine bundle: once for the page, once
 * for the audit frame) comes over the wire twice. The real host sends `no-cache` and answers a repeat with a 304 and no body, so
 * a path's bytes count once (`bytes`); `bytesRaw` counts every copy. Requests count every one.
 */
const weigh = (list: readonly Fetched[]): { requests: number; bytes: number; bytesRaw: number; repeated: string[]; fontBytes: number; imageBytes: number } => {
  const seen = new Set<string>();
  const once = list.filter((f) => !seen.has(f.path) && seen.add(f.path));
  return {
    requests: list.length,
    bytes: sum(once),
    bytesRaw: sum(list),
    repeated: [...new Set(list.filter((f) => !once.includes(f)).map((f) => f.path))],
    fontBytes: sum(once.filter((f) => f.type === 'font' || FONT.test(f.path))),
    imageBytes: sum(once.filter((f) => f.type === 'image')),
  };
};

/** Requests per top-level folder ("/runtime", "/js", ...) so a failing count says where the requests come from. Paths only, no content. */
const byFolder = (list: readonly Fetched[]): Record<string, number> =>
  list.reduce<Record<string, number>>((out, f) => { const key = `/${f.path.split('/')[1] ?? ''}`; out[key] = (out[key] ?? 0) + 1; return out; }, {});

const visit: { before: Fetched[]; first: Fetched[]; all: Fetched[]; llm: number } = { before: [], first: [], all: [], llm: -1 };

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL ?? '' });
  const page = await context.newPage();
  const net = watchFetched(page);
  const model = watchModel(page);
  await page.goto('index.html', { waitUntil: 'networkidle' });
  visit.before = await net.settle();
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  visit.first = await net.settle();
  await driveTo(page, 'result');
  visit.all = await net.settle();
  visit.llm = model.paths().length;
  await context.close();
});

test('PF-11 no model, model runtime or head module is fetched without an opt-in, and no request reaches the proxy', () => {
  // The filter must catch what the hotel really ships, or "0 bytes" proves nothing: every model file on disk, and the head module.
  const shipped = readdirSync(new URL('../../sites/hotel/shapeshift/models/', import.meta.url), { recursive: true }).filter((f) => /\.\w+$/.test(f) && f !== '.gitignore');
  expect(shipped.length, 'model files the hotel ships').toBeGreaterThan(0);
  for (const file of shipped) expect(MODEL_PATH.test(`/shapeshift/models/${file.replaceAll('\\', '/')}`), file).toBe(true);
  for (const module of ['shapeshift-head.js', 'shapeshift-voice.js', 'shapeshift-voice-worker.js']) expect(MODEL_PATH.test(`/shapeshift/${module}`), module).toBe(true);
  expect(MODEL_PATH.test('/shapeshift/shapeshift.js') || MODEL_PATH.test('/shapeshift/audit-axe.js')).toBe(false);
  const models = visit.all.filter((f) => MODEL_PATH.test(f.path));
  const bytes = sum(models);
  writeResult({
    id: 'PF-11', title: 'Models lazy: bytes of models fetched before any opt-in (hotel, whole booking)', budget: 'models only after opt-in: 0 bytes before',
    budgetMs: MODEL_BYTES_BEFORE_OPT_IN, unit: 'bytes', status: bytes === MODEL_BYTES_BEFORE_OPT_IN && visit.llm === 0 ? 'pass' : 'fail',
    n: visit.all.length, max: bytes, modelFiles: models.map((f) => f.path), modelProxyRequests: visit.llm,
    note: 'budgetMs holds the byte budget (0). The other half, that a model does load once the visitor opts in, is not tested: no opt-in control is wired into the hotel yet',
  });
  expect(models.map((f) => f.path), 'model files fetched').toEqual([]);
  expect(visit.llm, 'requests to the model proxy').toBe(0);
});

test('PF-12 first load: requests and bytes before and after a mode is chosen, no fonts, icons within budget', () => {
  const before = weigh(visit.before);
  const first = weigh(visit.first.filter((f) => !MODEL_PATH.test(f.path)));
  const icons = readFileSync(new URL('../../packages/core/src/catalog/icons.svg', import.meta.url));
  const iconsFileGzip = gzipSync(icons, { level: 9 }).length;
  const ok =
    before.bytes <= FIRST_LOAD.noProfile.bytes && before.requests <= FIRST_LOAD.noProfile.requests &&
    first.bytes <= FIRST_LOAD.withProfile.bytes && first.requests <= FIRST_LOAD.withProfile.requests &&
    first.fontBytes <= FONTS_MAX_BYTES && first.imageBytes <= ICONS_MAX_BYTES && iconsFileGzip <= ICONS_MAX_BYTES;
  const biggest = [...visit.first].sort((a, b) => b.bytes - a.bytes).slice(0, 5).map((f) => ({ path: f.path, bytes: f.bytes }));
  writeResult({
    id: 'PF-12', title: 'Page weight: transfer before a mode is chosen and up to the first shaped screen (hotel)',
    budget: `no profile <= ${FIRST_LOAD.noProfile.bytes} B and ${FIRST_LOAD.noProfile.requests} requests; with profile <= ${FIRST_LOAD.withProfile.bytes} B and ${FIRST_LOAD.withProfile.requests} requests; fonts 0 B; icons <= ${ICONS_MAX_BYTES} B`,
    unit: 'bytes', status: ok ? 'pass' : 'fail', n: visit.first.length, max: first.bytes,
    beforeChoice: before, beforeByFolder: byFolder(visit.before), beforeShapeshiftFiles: visit.before.filter((f) => f.path.startsWith('/shapeshift')).map((f) => f.path), firstScreen: first, iconsFileGzipBytes: iconsFileGzip, iconsFileBytes: icons.length, biggest,
    note: 'bytes: gzip level 9 of the file on disk (what a CDN sends), headers not counted, a repeated path counted once (bytesRaw counts every copy); the hotel has no stored profile, so "with profile" is the first shaped screen after choosing a mode',
  });
  expect(before.bytes, 'bytes before a mode is chosen').toBeLessThanOrEqual(FIRST_LOAD.noProfile.bytes);
  expect(before.requests, 'requests before a mode is chosen').toBeLessThanOrEqual(FIRST_LOAD.noProfile.requests);
  expect(first.bytes, 'bytes up to the first shaped screen').toBeLessThanOrEqual(FIRST_LOAD.withProfile.bytes);
  expect(first.requests, 'requests up to the first shaped screen').toBeLessThanOrEqual(FIRST_LOAD.withProfile.requests);
  expect(first.fontBytes, 'font bytes').toBeLessThanOrEqual(FONTS_MAX_BYTES);
  expect(first.imageBytes, 'image bytes').toBeLessThanOrEqual(ICONS_MAX_BYTES);
});
