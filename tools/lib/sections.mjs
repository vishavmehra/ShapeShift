// The sections of the four public pages, as data for tools/lib/public-pages.mjs (renderSections). Each block names a copy key,
// so no visible string is written here (CLAUDE.md 4.2).
import { esc, foreign, hashList, table } from './public-pages.mjs';
import { ciSection, faqSection, regressionSection, siteSections } from './sections-facts.mjs';
import { wcagSection } from './wcag-matrix.mjs';

const CRITERIA = new URL('../../sites/hotel/data/wcag22.json', import.meta.url);

export const ENGINES = ['chromium', 'firefox', 'webkit'];
export const CONDITIONS = ['light', 'dark', 'forced-colors', 'reduced-motion', '320px'];
export const MODES = ['lean', 'large-simple', 'one-step'];

/**
 * security.md 9L, the check of one audit record, as text to copy. It is code, not prose, so it is not a copy key (it stays in English on
 * the Hindi page, like a command line). `base64ToBytes` and `canonicalize` are the two small helpers the note beside it names.
 */
const VERIFY_SNIPPET = [
  'const rec = await ShapeShift.debug.currentAuditRecord();   // read only, no personal data',
  '// rec = { planHash, catalogHash, result: "pass", ts, sig, keyId }',
  'const pub = await crypto.subtle.importKey("raw", base64ToBytes(ShapeShift.publicKey), { name: "Ed25519" }, false, ["verify"]);',
  'const msg = new TextEncoder().encode(canonicalize({ planHash: rec.planHash, catalogHash: rec.catalogHash, result: rec.result, ts: rec.ts }));',
  'await crypto.subtle.verify({ name: "Ed25519" }, pub, base64ToBytes(rec.sig), msg);   // true when the signature holds',
].join('\n');

export function conformanceSections(c, d, net) {
  const { t, has } = c;
  const name = (prefix, key) => (has(`${prefix}${key}`) ? t(`${prefix}${key}`) : key);
  const rt = d.runtime;
  const sections = [];
  sections.push({ h: 'conf.how.h', blocks: [['p', 'conf.how.p']] });
  sections.push({
    h: 'conf.runtime.h',
    blocks: [
      ['p', 'conf.runtime.p', { P1: rt.commit, P2: rt.upstream.replace(/^https:\/\/github\.com\//, ''), N1: rt.files.length }],
      ['p', rt.check.ok ? 'conf.runtime.ok' : 'conf.runtime.fail', { P1: rt.check.run, N1: rt.check.sites, N2: rt.check.files }],
      ['p', 'conf.runtime.excluded', { P1: rt.excluded.join(', ') }],
      ['raw', hashList(rt.files.map(([file, hash]) => [file, `runtime/${file}`, hash]))],
    ],
  });
  sections.push(...siteSections(c, d));
  sections.push(...[ciSection(c, d)].filter(Boolean));
  const axe = d.axe;
  const axeBlocks = axe
    ? [
        ['p', 'conf.axe.p', { P1: axe.tool.replace(/^axe-core /, ''), N1: axe.pages }],
        ['p', 'conf.axe.stamp', { P1: axe.run }],
        ['raw', table(t('conf.axe.caption'), [t('conf.axe.col.condition'), ...ENGINES.map((e) => t(`conf.engine.${e}`))],
          CONDITIONS.filter((k) => axe.conditions[k]).map((k) => [t(`conf.condition.${k}`), ...ENGINES.map((e) => {
            const cell = axe.conditions[k][e];
            return cell ? t('conf.axe.cell', { N1: cell.pass, N2: cell.total }) : t('conf.axe.cell.none');
          })]))],
        ['p', 'conf.axe.limit'],
      ]
    : [['p', 'conf.axe.none']];
  sections.push({ h: 'conf.axe.h', blocks: axeBlocks });
  const sh = d.shaped;
  sections.push({
    h: 'conf.shaped.h',
    blocks: sh
      ? [
          ['p', 'conf.shaped.p', { P1: sh.catalogVersion, N1: sh.screens }],
          ['raw', table(t('conf.shaped.caption'), ['mode', 'screens', 'violations', 'incomplete'].map((k) => t(`conf.shaped.col.${k}`)),
            MODES.filter((m) => sh.modes[m]).map((m) => [t(`conf.mode.${m}`), String(sh.modes[m].screens), String(sh.modes[m].violations), String(sh.modes[m].incomplete)]))],
        ]
      : [['p', 'conf.shaped.none']],
  });
  const f = d.fault;
  sections.push({
    h: 'conf.fault.h',
    blocks: f && Object.keys(f.faults).length > 0
      ? [
          ['p', 'conf.fault.p'],
          ['p', 'conf.fault.stamp', { P1: f.run }],
          ['raw', table(t('conf.fault.caption'), [t('conf.fault.col.fault'), t('conf.fault.col.passed')],
            Object.entries(f.faults).map(([id, v]) => [name('conf.fault.', id), v.skipped ? t('conf.fault.cell.skipped', { N1: v.pass, N2: v.total, N3: v.skipped }) : t('conf.axe.cell', { N1: v.pass, N2: v.total })]))],
        ]
      : f
        ? [['p', 'conf.fault.empty', { P1: f.run }]]
        : [['p', 'conf.fault.none']],
  });
  const m = d.model;
  const cell = { pass: 'conf.model.cell.zero', fail: 'conf.model.cell.failed', skipped: 'conf.model.cell.skipped' };
  sections.push({
    h: 'conf.model.h',
    blocks: [
      ['p', 'conf.model.p'],
      ...(m && m.rows.length
        ? [['p', 'conf.model.stamp', { P1: m.run }],
          ['raw', table(t('conf.model.caption'), ['mode', 'engine', 'requests'].map((k) => t(`conf.model.col.${k}`)),
            m.rows.map((r) => [t(`conf.mode.${r.mode}`), t(`conf.engine.${r.engine}`), t(cell[r.status])]))]]
        : [['p', 'conf.model.none']]),
      ['p', 'conf.model.scope'],
    ],
  });
  const a = d.attestation;
  // The first sentence says "unsigned" until a signed records.json and a public key are committed. The 3 steps of security.md 9L follow as
  // plain words and as the procedure, never as a result: nothing here runs them or says they were run.
  sections.push({
    h: 'conf.attest.h',
    blocks: [
      a.records > 0 && a.publicKey ? ['p', 'conf.attest.present', { N1: a.records }] : ['p', 'conf.attest.unsigned'],
      ['h3', 'conf.verify.h'],
      ['p', 'conf.verify.lede'],
      ['ul', ['conf.verify.step1', 'conf.verify.step2', 'conf.verify.step3']],
      ['p', 'conf.verify.note'],
      ['raw', `<pre lang="en"><code>${esc(VERIFY_SNIPPET)}</code></pre>`],
    ],
  });
  sections.push({ h: 'conf.sr.h', blocks: [d.screenReader.transcripts > 0 ? ['p', 'conf.sr.some', { N1: d.screenReader.transcripts }] : ['p', 'conf.sr.none']] });
  sections.push({ h: 'conf.people.h', blocks: [['p', 'conf.people.p']] });
  sections.push(regressionSection(c, d));
  sections.push(wcagSection(c, d, CRITERIA));
  sections.push(faqSection());
  sections.push({ h: 'conf.limits.h', blocks: [['ul', [1, 2, 3, 4, 5, 6].map((n) => `conf.limits.${n}`)]] });
  sections.push({
    h: 'conf.links.h',
    blocks: [['links', [['agent-manifest.json', t('conf.link.manifest')], [net, t('conf.link.network')], ['data/conformance.json', t('conf.link.data')]]]],
  });
  return sections;
}

/**
 * @param hindi 'none' (only English is written: the line says so), 'pending' (Hindi pages exist, drafted by a machine and not
 *              reviewed: the line says that) or 'reviewed' (nothing to confess: the line is left out)
 */
export function accessibilitySections(hindi = 'none') {
  const list = (h, keys) => ({ h, blocks: [['ul', keys]] });
  const numbered = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}.${i + 1}`);
  const languageLine = { none: ['acc.notdone.4'], pending: ['acc.notdone.4.hi'], reviewed: [] }[hindi];
  return [
    { h: 'acc.scope.h', blocks: [['p', 'acc.scope.p']] },
    { h: 'acc.aim.h', blocks: [['p', 'acc.aim.p']] },
    list('acc.done.h', numbered('acc.done', 5)),
    list('acc.notdone.h', [...numbered('acc.notdone', 3), ...languageLine]),
    { h: 'acc.limits.h', blocks: [['p', 'acc.limits.head'], ['p', 'acc.limits.head2'], ['p', 'acc.limits.voice'], ['p', 'acc.limits.speech'], ['p', 'acc.limits.ai'], ['p', 'acc.limits.runtime']] },
    { h: 'acc.feedback.h', blocks: [['p', 'acc.feedback.p']] },
  ];
}

export function licenceSections(c, third) {
  const { t } = c;
  return [
    { h: 'lic.own.h', blocks: [['p', 'lic.own.p'], ['links', [['licenses/LICENSE.txt', t('lic.files.own')]]]] },
    { h: 'lic.runtime.h', blocks: [['p', 'lic.runtime.p', { P1: third.runtime.commit }], ['links', [['runtime/LICENSE.txt', t('lic.runtime.link')]]]] },
    { h: 'lic.axe.h', blocks: [['p', 'lic.axe.p']] },
    {
      h: 'lic.pkg.h',
      blocks: [['raw', table(t('lic.pkg.caption'), ['package', 'version', 'licence'].map((k) => t(`lic.pkg.col.${k}`)), third.packages.map((p) => [p.name, p.version, p.licence]))]],
    },
    {
      h: 'lic.models.h',
      blocks: [['p', 'lic.models.p'], ['raw', table(t('lic.models.caption'), ['file', 'feature', 'licence'].map((k) => t(`lic.models.col.${k}`)), third.models.map((x) => [{ code: x.path }, foreign(c.locale, x.feature), x.licence]))]],
    },
    { h: 'lic.assets.h', blocks: [['p', 'lic.assets.p']] },
    { h: 'lic.files.h', blocks: [['links', [['licenses/THIRD_PARTY.txt', t('lic.files.third')], ['licenses/ASSETS.txt', t('lic.files.assets')]]]] },
  ];
}

export const privacySections = () => [
  { h: 'privacy.demo.h', blocks: [['p', 'privacy.demo.p']] },
  { h: 'privacy.here.h', blocks: [['ul', [1, 2, 3].map((n) => `privacy.here.${n}`)]] },
  { h: 'privacy.device.h', blocks: [['p', 'privacy.device.p']] },
  { h: 'privacy.ai.h', blocks: [1, 2, 3, 4, 5].map((n) => ['p', `privacy.ai.${n}`]) },
  { h: 'privacy.key.h', blocks: [['p', 'privacy.key.p']] },
  { h: 'privacy.seen.h', blocks: [['p', 'privacy.seen.p']] },
  { h: 'privacy.cookie.h', blocks: [['p', 'privacy.cookie.p']] },
  { h: 'privacy.book.h', blocks: [['p', 'privacy.book.p']] },
  { h: 'privacy.shapeshift.h', blocks: [['p', 'privacy.shapeshift.p']] },
];
