// The accessibility statement and the privacy notice say what the code does today: the voice input and the head pointer are IN
// PROGRESS (shell/ext/voice.ts and head.ts exist, with unit tests and a browser test that adds the page glue itself, but no page a
// visitor can reach registers them); read aloud is built. These tests read the source and fail the day that changes,
// so a page cannot go on saying "not available yet" about something a visitor can now use (or the reverse). Source text only: they
// do not run a browser. When one fails, change the copy first (sites/hotel/copy/public.en.json and public.hi.json), then the test.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { claimNumbers } from '../lib/claim-numbers.mjs';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const read = (path) => readFileSync(join(repo, path), 'utf8');
const walk = (dir, ext) =>
  readdirSync(join(repo, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(repo, rel)).isDirectory()) return name === 'node_modules' || name === 'dist' || name === 'runtime' || name === 'shapeshift' ? [] : walk(rel, ext);
    return ext.some((e) => name.endsWith(e)) ? [rel] : [];
  });

/** Where a visitor's page could start the microphone, the camera or the head pointer: the shell and each site's own scripts. */
// The extensions themselves (shell/ext/voice.ts, head.ts) do nothing until start.ts registers them or a site hands them the chunk to load.
const REACHABLE = ['packages/core/src/shell/start.ts', ...['hotel', 'taxi', 'steward'].flatMap((s) => walk(`sites/${s}/js`, ['.js']))];
// Defining the elements (defineSsVoiceControl, defineSsHeadControl) shows nothing to a visitor. A control is reachable when something places it
// or hands it the script to load: the lazy chunks, or an element made or written into the page. Opening the microphone or the camera is always reachable.
const WIRING = /voiceExtension|headExtension|shapeshift-voice|shapeshift-head|createElement\(\s*['"]ss-(voice|head)-control|<ss-(voice|head)-control|getUserMedia|SpeechRecognition/;

describe('what the pages say about voice input and the head pointer', () => {
  it('is true: only the hotel\'s and the taxi\'s shaped-screen glue offer voice and head, and nothing else a visitor can reach opens the microphone or the camera', () => {
    const found = REACHABLE.filter((file) => WIRING.test(read(file)));
    expect(
      found,
      'the set of pages that offer voice or head is not the hotel\'s and the taxi\'s shaped-screen glue alone: change acc.limits.voice, acc.limits.head, acc.limits.head2, conf.limits.3, lic.models.p and privacy.device.p (public.en.json and public.hi.json) and the README bullet before changing this test. Say "in progress" until tests/e2e/inputs-ext.spec.ts is green in all three engines on the real page (not with its own glue) and a real microphone and camera have been tried; do not say "works" before that',
    ).toEqual(['sites/hotel/js/shaped-start.js', 'sites/taxi/js/shaped-start.js']);
  });

  it('keeps both controls off until the visitor turns them on', () => {
    expect(read('packages/core/src/input/head/config.ts')).toMatch(/HEAD_POINTER_DEFAULT_ON = false/);
    for (const site of ['hotel', 'taxi']) {
      const glue = read(`sites/${site}/js/shaped-start.js`);
      expect(glue, site).not.toMatch(/getUserMedia|SpeechRecognition|\.start\(\)/);
    }
    expect(read('packages/core/src/shell/ext/voice.ts')).toMatch(/Off until the visitor taps/);
  });

  it('keeps the design facts the head-pointer text states: no gesture accept, and dwell cannot reach a dialog accept', () => {
    const targets = read('packages/core/src/input/head/targets.ts');
    expect(targets).toContain('data-ss-no-dwell');
    expect(targets).toMatch(/accept button must never be reached by dwell/);
  });

  it('keeps the recognizer on the device and in English, as the voice text says', () => {
    const web = read('packages/core/src/input/voice/web-speech.ts');
    expect(web).toContain('processLocally: true');
    expect(web).toContain("P0_LANG = 'en-US'");
  });
});

describe('what the pages say about read aloud', () => {
  it('is true: the engine registers the speech switch, off unless a speech preset turned it on', () => {
    const start = read('packages/core/src/shell/start.ts');
    expect(start).toContain('registerExtension(speechExtension({ on: speechOn === true }))');
  });

  it('speaks only with a voice that is on the device, and never in Standard (lean)', () => {
    expect(read('packages/core/src/output/voice-pick.ts')).toContain('voice.localService === true');
    expect(read('packages/core/src/output/speech.ts')).toMatch(/Never in lean semantic mode/);
  });
});

describe('what the privacy notice says about the microphone and the camera', () => {
  it('matches the copy: the notice says these pages do not use them, and no page script can', () => {
    const en = JSON.parse(read('sites/hotel/copy/public.en.json'));
    expect(en['privacy.device.p'].text).toMatch(/do not open your microphone or your camera on their own/);
    expect(en['acc.limits.voice'].text).toMatch(/The Steward does not offer it/);
    expect(en['acc.limits.voice'].text).not.toMatch(/taxi[^.]*do not offer/); // the taxi offers it now (js/shaped-start.js)
    expect(en['acc.limits.head'].text).toMatch(/The Steward does not offer it/);
    expect(en['acc.limits.head'].text).not.toMatch(/taxi[^.]*do not offer/); // the taxi offers it now (js/shaped-start.js)
    expect(en['acc.limits.voice'].text).toMatch(/Nothing has been tried with a real microphone/);
    expect(en['acc.limits.head'].text).toMatch(/Nothing has been tried with a real camera/);
  });

  it('says "in progress" for both, and never that they work, until the wiring and the browser test are in', () => {
    const en = JSON.parse(read('sites/hotel/copy/public.en.json'));
    for (const key of ['acc.limits.voice', 'acc.limits.head', 'conf.limits.3', 'lic.models.p', 'privacy.device.p']) {
      expect(en[key].text, key).toMatch(/in progress/);
      expect(en[key].text, key).not.toMatch(/\b(works|working|is available now|can be used now)\b/i);
    }
  });
});

describe("which AI providers the public text names (NEW-18: the shared chain is Nebius, then Anthropic; the visitor's own key comes first)", () => {
  const files = ['README.md', 'assets/architecture.svg', 'assets/copy.en.json', 'sites/hotel/copy/public.en.json', 'sites/taxi/copy/public.en.json', 'sites/hotel/privacy.html', 'sites/taxi/privacy.html', 'sites/steward/copy/en.json', 'sites/steward/index.html', 'sites/steward/privacy.html'];
  it('never names Gemini in the privacy text, the steward copy or the README', () => {
    for (const file of files) expect(read(file), file).not.toMatch(/gemini/i);
  });
  it('names Nebius and Anthropic Claude, in that order, with the date the terms were read', () => {
    const en = JSON.parse(read('sites/hotel/copy/public.en.json'));
    expect(en['privacy.ai.2'].text).toMatch(/Nebius[\s\S]*Anthropic Claude/);
    expect(en['privacy.ai.3'].text).toMatch(/22 December 2026/);
    expect(en['privacy.ai.3'].text).toMatch(/27 December 2026/);
    expect(en['privacy.ai.3'].text).toMatch(/within 30 days/);
    const steward = JSON.parse(read('sites/steward/copy/en.json'));
    expect(steward['privacy.ask.text'].text).toMatch(/Nebius first[\s\S]*Anthropic's Claude/);
  });
});

// Figures from outside this repository that were NOT read at their source stay out of every public text (claims register E-03, E-04, E-07).
describe('public text carries no outside figure that was not checked at its source', () => {
  const files = ['README.md', 'assets/copy.en.json', 'sites/hotel/copy/public.en.json', 'sites/taxi/copy/public.en.json', 'sites/steward/copy/en.json', 'sites/hotel/privacy.html', 'sites/hotel/conformance.html', 'sites/hotel/accessibility.html'];
  it('names no accessiBe fine, no SUPPLE++ percentage and no lawsuit count', () => {
    for (const file of files) expect(read(file), file).not.toMatch(/accessiBe|26\.4\s?%|\b73\s?%|5,?114\s+(?:US |digital )?(?:accessibility )?lawsuits/i);
  });
});

describe('the README', () => {
  const readme = read('README.md');
  it('has none of the words the submission rules forbid (compliance, certification, "fully private", "powered by GPT", WebLLM)', () => {
    expect(readme).not.toMatch(/\bcomplian(t|ce)\b|\bcertif(ied|ication)\b|fully accessible|fully private|powered by gpt|webllm/i);
  });
  it('states both licences: MIT for the project, Apache-2.0 for the vendored runtime', () => {
    expect(readme).toMatch(/MIT/);
    expect(readme).toMatch(/Apache[- ]2\.0|Apache License/);
  });
  it('says voice and head-pointer input are in progress, not that they work', () => {
    const line = readme.split('\n').find((l) => l.startsWith('- **Voice and head-pointer input**')) ?? '';
    expect(line).toMatch(/are in progress/);
    expect(line).toMatch(/the Steward does not offer them/);
    expect(line).not.toMatch(/taxi[^.;]*do not offer/); // the taxi offers them now (js/shaped-start.js)
    expect(line).toMatch(/Neither has been tried with a real microphone or camera/);
    expect(line).not.toMatch(/\b(works|working|is available now)\b/i);
  });
  // The section has two honest states. Until sessions happen it says none is recorded. After they happen it reports counts (never percentages
  // from a handful of people), says it is a small informal test and not a study, and carries no names or contact details.
  const testing = (readme.split(/^## Testing with people\s*$/m)[1] ?? '').split(/^## /m)[0] ?? '';
  it('has a Testing with people section that says either that no testing is recorded, or how few people took part and that it is not a study', () => {
    expect(testing.trim().length).toBeGreaterThan(0);
    if (/We tested with/.test(testing)) {
      expect(testing).toMatch(/small, informal test, not a study/);
      expect(testing).toMatch(/What still needs work/);
    } else {
      expect(testing).toMatch(/No testing with disabled people is recorded/);
    }
  });
  it('reports no percentages, no statistics words and no names or contact details in the Testing with people section', () => {
    expect(testing).not.toMatch(/%|\bpercent/i);
    expect(testing).not.toMatch(/\b(statistically|significant(ly)?|proves?|proved|validated)\b/i);
    expect(testing).not.toMatch(/@|\bemail\b|\bphone\b|\bdiagnos/i);
    expect(testing).not.toMatch(/\bcomplian(t|ce)\b|\bcertif(ied|ication)\b/i);
  });
  it('states, about the code, only numbers the code agrees with (provider addresses, invariants, cookie lifetimes, the runtime pin, ports, image sizes, browser engines, modelled agents)', async () => {
    const rows = await claimNumbers(repo, ['README.md', 'sites/hotel/copy/public.en.json', 'sites/taxi/copy/public.en.json']);
    expect(rows.filter((r) => !r.ok).map((r) => `${r.id}: states ${JSON.stringify(r.stated)}, ${r.source} says ${JSON.stringify(r.truth)}`)).toEqual([]);
    // A rewrite of the text must not silently switch the check off: each of these figures is stated in the README today.
    const stated = new Set(rows.filter((r) => r.file === 'README.md').map((r) => r.id));
    for (const id of ['provider-addresses', 'invariants', 'cookie-days-local', 'session-cookie-one-day', 'runtime-pin', 'dev-port', 'screenshot-sizes', 'browser-engines']) {
      expect(stated.has(id), `${id} is no longer stated in the README: update tools/lib/claim-numbers.mjs with the text`).toBe(true);
    }
  });
  it('tells owners not to add analytics that capture SHAPESHIFT events, and says its own pages have none', () => {
    expect(readme).toMatch(/Do not add analytics that capture SHAPESHIFT events/);
    expect(readme).toMatch(/no analytics, advertising or tra/i);
  });
  it('stays within the 250 lines the submission outline allows', () => {
    expect(readme.split('\n').length).toBeLessThanOrEqual(250);
  });
});

// R2 ("a tap never calls a model") is a Site-mode claim. In Steward mode picking an option on a peer's screen sends one turn to that
// peer (README "One stated exception"). T-344: wherever the README or the shipped diagram text says taps are model-free, the scope is
// in the same sentence or the exception is stated beside it, so no reader takes it for a claim about every mode.
describe('the "no tap calls a model" claim is scoped to Site mode (R2)', () => {
  const sentences = (text) => text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  const TAP_CLAIM = /\b(no tap calls a model|every tap with no model call|every tap with zero model calls|runs every tap with zero model calls)\b/i;
  it('says in the README which mode it is about, and states the Steward exception once, in the same place as the Site-mode sentence', () => {
    const readme = read('README.md');
    const hits = sentences(readme).filter((s) => TAP_CLAIM.test(s));
    expect(hits.length).toBeGreaterThan(0);
    expect(readme).toMatch(/In Site mode no tap calls a model\. In Steward mode, picking an option on a peer's screen sends one turn to that peer\./);
    // The two sentences that do not name the mode are the flow-graph description (it describes Site mode's engine) and the diagram text.
    for (const s of hits) expect(/Site mode|flow graph|flow file|diagram|In the visitor's browser/i.test(s), `unscoped tap claim: ${s.slice(0, 120)}`).toBe(true);
  });
  it('never says taps are model-free in the Steward, privacy or accessibility copy without the scope', () => {
    for (const file of ['sites/steward/copy/en.json', 'sites/hotel/copy/public.en.json', 'sites/taxi/copy/public.en.json', 'assets/copy.en.json']) {
      let text;
      try { text = read(file); } catch { continue; }
      const bad = sentences(text).filter((s) => /\b(no tap|every tap|any tap|taps never)\b[^.]*\bmodel/i.test(s) && !/Site mode|flow graph|booking screens|hotel|taxi/i.test(s));
      expect(bad.map((s) => `${file}: ${s.slice(0, 120)}`)).toEqual([]);
    }
  });
});
