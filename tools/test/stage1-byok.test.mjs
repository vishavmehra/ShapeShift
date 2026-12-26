// tools/stage1-byok.mjs (T-517, testing.md 13K.4 E10): the judgement of a BYOK-only Stage 1 rehearsal and the manifest copy it runs on.
// The live run (Chrome, the pinned clone) is `node tools/stage1-byok.mjs`; here the report text is a fixture, so no browser is needed.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyAsByokOnly, judgeByokRun } from '../stage1-byok.mjs';

const GOOD = [
  'PASS    F1 files.secrets: No API key in the public files (§4)',
  '          INFO: The check typed its key in the AI model settings, as a visitor would.',
  'INFO    P2 page.model: A real model accepts the page\'s request (§3, §6)',
  'PASS    P6 page.key: The visitor\'s key goes only to the model router (§4)',
  'Result: PASS. The files and the page meet the Stage 1 criteria.',
].join('\n');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('judgeByokRun', () => {
  it('accepts a report with the key checks PASS, the model request INFO and a typed key', () => {
    expect(judgeByokRun(GOOD, 0)).toEqual([]);
  });
  it('names each way the run can be wrong', () => {
    expect(judgeByokRun(GOOD.replace('INFO    P2', 'FAIL    P2'), 1).join()).toMatch(/exited 1.*FAIL line.*P2 page\.model is not INFO/);
    expect(judgeByokRun(GOOD.replace('PASS    P6', 'WARN    P6'), 0)).toEqual(['P6 page.key is not PASS']);
    expect(judgeByokRun(GOOD.replace('PASS    F1', 'WARN    F1'), 0)).toEqual(['F1 files.secrets is not PASS']);
  });
  it('fails a run where the check typed no key: that is the publisher_funded hotel, where P6 passes for nothing', () => {
    const vacuous = GOOD.replace('The check typed its key in the AI model settings, as a visitor would.', 'The check typed no key, and the page sent no provider a key of its own.');
    expect(judgeByokRun(vacuous, 0).join()).toMatch(/did not type a key.*typed no key/);
  });
});

describe('copyAsByokOnly', () => {
  it('copies the site with publisher_funded false and leaves the source manifest alone', () => {
    const src = mkdtempSync(join(tmpdir(), 'ss-byok-src-'));
    const dest = mkdtempSync(join(tmpdir(), 'ss-byok-dst-'));
    scratch.push(src, dest);
    mkdirSync(join(src, 'demo'));
    const manifest = { name: 'demo', llm_router: { base_url: '/llm/v1', publisher_funded: true, byok_router: 'https://api.otari.ai/api/v1' } };
    writeFileSync(join(src, 'demo', 'agent-manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(src, 'demo', 'index.html'), '<title>x</title>');
    const sitesDir = copyAsByokOnly(src, 'demo', dest);
    const copy = JSON.parse(readFileSync(join(sitesDir, 'demo', 'agent-manifest.json'), 'utf8'));
    expect(copy.llm_router).toEqual({ base_url: '/llm/v1', publisher_funded: false, byok_router: 'https://api.otari.ai/api/v1' });
    expect(readFileSync(join(sitesDir, 'demo', 'index.html'), 'utf8')).toBe('<title>x</title>');
    expect(JSON.parse(readFileSync(join(src, 'demo', 'agent-manifest.json'), 'utf8')).llm_router.publisher_funded).toBe(true);
  });
});
