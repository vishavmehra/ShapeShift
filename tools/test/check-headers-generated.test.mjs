// tools/check-headers-generated.mjs (gap T-592): the hotel's and the taxi's `_headers` rules equal the rules generated from the steward's page policy and the
// site's own page list. Positive on the real files; each planted drift is named by path and header, never by printing a whole policy.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAGES, diff, generate, immutableProblems, ruleMap } from '../check-headers-generated.mjs';

const sites = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'sites');
const networks = { hotel: ['seabreeze_hotel.network.json'], taxi: ['harbour_taxis.network.json'] };
const committed = (site) => readFileSync(join(sites, site, '_headers'), 'utf8');
const problems = (site, text) => diff(site, ruleMap(text), generate(site, networks[site]));

describe('generated _headers rules', () => {
  it.each(['hotel', 'taxi'])('the committed %s file equals them', (site) => {
    expect(problems(site, committed(site))).toEqual([]);
    expect(ruleMap(committed(site)).size).toBe(PAGES[site].wasm.length + PAGES[site].plain.length + 1 + 1 + 5 + 1 + 2); // pages, bridge, sandbox, 5 discovery, the network, 2 cache
  });

  it('the comments and the order of rules are free; only the rules count', () => {
    const text = `# nothing here counts\n${committed('hotel')}\n# and nor does this\n`;
    expect(problems('hotel', text)).toEqual([]);
  });

  it('a hand edit of one page policy is named by its path and header', () => {
    const text = committed('hotel').replace("/help*\n  Content-Security-Policy: default-src 'self'; script-src 'self';", "/help*\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://cdn.example;");
    expect(text).not.toBe(committed('hotel'));
    expect(problems('hotel', text)).toEqual([
      'sites/hotel/_headers /help*: Content-Security-Policy differs from the generated value',
      'sites/hotel/_headers /help*: Content-Security-Policy is not in the generated set',
    ]);
  });

  it('a key provider that left the shared list, or a header that went missing, fails', () => {
    const origin = 'https://openrouter.ai';
    expect(committed('taxi')).toContain(origin);
    const dropped = committed('taxi').replaceAll(` ${origin}`, '');
    expect(problems('taxi', dropped).length).toBeGreaterThan(0);
    const noNosniff = committed('taxi').replace(/(\/quote\*\n(?: {2}.*\n){3}) {2}X-Content-Type-Options: nosniff\n/, '$1');
    expect(noNosniff).not.toBe(committed('taxi'));
    expect(problems('taxi', noNosniff)).toContain('sites/taxi/_headers /quote*: X-Content-Type-Options differs from the generated value');
  });

  it('a missing page rule, an extra rule and a changed discovery header are all reported', () => {
    const base = committed('hotel');
    expect(problems('hotel', base.replace(/\/book\*\n(?: {2}.*\n)+/, ''))).toEqual(['sites/hotel/_headers: no rule for /book*']);
    expect(problems('hotel', `${base}\n/extra*\n  X-Content-Type-Options: nosniff\n`)).toEqual(['sites/hotel/_headers: rule /extra* is not in the generated set']);
    const cors = problems('hotel', base.replace('/links.json\n  Access-Control-Allow-Origin: *', '/links.json\n  Access-Control-Allow-Origin: https://elsewhere.example'));
    expect(cors).toContain('sites/hotel/_headers /links.json: Access-Control-Allow-Origin differs from the generated value');
  });

  it('T-456: no committed or generated rule is immutable (the engine and model files have fixed names)', () => {
    for (const site of ['hotel', 'taxi']) {
      expect(immutableProblems(site, ruleMap(committed(site)))).toEqual([]);
      expect(immutableProblems(site, generate(site, networks[site]))).toEqual([]);
    }
    expect(committed('hotel')).not.toMatch(/Cache-Control:.*immutable/i);
  });

  it('T-456: immutable on an unhashed path (a wildcard, the models, a fixed engine name) is named; a content-hashed file name is allowed', () => {
    const one = (path, value) => new Map([[path, [`Cache-Control: ${value}`]]]);
    const imm = 'public, max-age=31536000, immutable';
    for (const path of ['/shapeshift/*', '/shapeshift/models/face_landmarker.task', '/shapeshift/shapeshift.js', '/shapeshift/shapeshift.js/']) {
      expect(immutableProblems('hotel', one(path, imm)), path).toEqual([`sites/hotel/_headers ${path}: immutable needs a content-hashed file name`]);
    }
    expect(immutableProblems('hotel', one('/shapeshift/shapeshift.3f9a1c2b.js', imm))).toEqual([]);
    expect(immutableProblems('hotel', one('/shapeshift/models/encoder-0123456789abcdef.onnx', imm))).toEqual([]);
    expect(immutableProblems('hotel', one('/shapeshift/*', 'no-cache'))).toEqual([]);
    expect(immutableProblems('hotel', one('/attest/*', 'public, max-age=300'))).toEqual([]);
  });

  it('is a root script and not part of npm run check', () => {
    const scripts = JSON.parse(readFileSync(join(sites, '..', 'package.json'), 'utf8')).scripts;
    expect(scripts['check:headers:generated']).toBe('node tools/check-headers-generated.mjs');
    expect(scripts.check).not.toContain('headers-generated');
  });
});
