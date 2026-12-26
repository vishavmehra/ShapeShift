// _headers for the Steward (Cloudflare Pages): generated from data/peers.json by src/render.js, so this test
// proves it is current, and pins the policy the way sites/hotel/test/headers.test.mjs does (H1 to H8).
// The one difference from the hotel: the Steward may call the listed sites, so connect-src and frame-src also
// carry each listed site's origin (the runtime fetches their manifest and network, and loads their action
// bridge in a hidden frame). Nothing else is allowed. What Cloudflare really does is VERIFY IN CLOUDFLARE.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { renderAll } from "../src/render.js";
import { BYOK_ORIGINS } from "../src/headers.js";
import { readJson, readText, siteDir } from "./harness.mjs";

const text = readText("_headers");
const WASM = "'wasm-unsafe-eval'"; // the engine's voice and head chunks compile wasm: the pages allow it, nothing else does
const PAGE_RULES = ["/", "/index*", "/privacy*"];
const rules = [];
for (const line of text.split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  if (!/^\s/.test(line)) rules.push({ path: line.trim(), headers: new Map() });
  else rules.at(-1).headers.set(line.slice(0, line.indexOf(":")).trim().toLowerCase(), line.slice(line.indexOf(":") + 1).trim());
}
const matches = (rule, url) => new RegExp(`^${rule.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(url);
const headersOf = (url) => {
  const seen = new Map();
  for (const rule of rules.filter((r) => matches(r, url))) for (const [name, value] of rule.headers) seen.set(name, [...(seen.get(name) ?? []), value]);
  return seen;
};
const csp = (url) => headersOf(url).get("content-security-policy")?.[0];
const sources = (policy, name) => policy.split(";").map((part) => part.trim().split(/\s+/)).find(([n]) => n === name)?.slice(1);
const pages = readdirSync(siteDir).filter((file) => file.endsWith(".html"));
const pageUrls = pages.flatMap((file) => [`/${file}`, `/${file.slice(0, -5)}`]).concat("/");
const HTML_URLS = [...pageUrls, "/bridge/action-bridge.html"];
const PEERS = readJson("agent-manifest.json").allowed_peers;
const SEVEN = [
  "https://api.otari.ai", "https://eu.api.otari.ai", "https://openrouter.ai",
  "https://generativelanguage.googleapis.com", "https://api.openai.com", "https://api.groq.com", "https://api.anthropic.com",
];

test("_headers is current: it is exactly what src/render.js builds from data/peers.json", () => {
  assert.equal(text, renderAll()._headers);
});

test("the seven providers are read from data/byok-origins.json and are exactly the runtime's panel (D-104a, D-119)", () => {
  assert.deepEqual(BYOK_ORIGINS, SEVEN);
  assert.deepEqual(readJson("data/byok-origins.json").origins, SEVEN);
});

test("H1: connect-src is 'self', the seven providers and each listed site's production origin, as bare https origins, nothing else", () => {
  for (const url of pageUrls) {
    const connect = sources(csp(url), "connect-src");
    assert.deepEqual(connect, ["'self'", ...SEVEN, ...PEERS], url);
    for (const source of connect.filter((s) => s !== "'self'")) {
      const parsed = new URL(source);
      assert.equal(parsed.origin, source, `${source} is not a bare origin (path or trailing slash)`);
      assert.equal(parsed.protocol, "https:", `${source} is not https (D-134)`);
    }
    for (const bad of ["*", "https:", "http:", "ws:", "wss:", "data:", "blob:"]) assert.ok(!connect.includes(bad), `${url} allows ${bad}`);
  }
});

test("H2: script-src is 'self' (and wasm-unsafe-eval on the pages) wherever a rule sets one, except the sandbox worker's blob module; no eval", () => {
  const withScript = rules.filter((rule) => /script-src/.test(rule.headers.get("content-security-policy") ?? ""));
  assert.ok(withScript.length >= 5);
  for (const rule of withScript) {
    assert.deepEqual(sources(rule.headers.get("content-security-policy"), "script-src"), rule.path === "/runtime/sandbox-worker.js" ? ["blob:"] : PAGE_RULES.includes(rule.path) ? ["'self'", WASM] : ["'self'"], rule.path);
  }
  assert.doesNotMatch(text, /(?<!wasm-)unsafe-eval|strict-dynamic|script-src[^;]*unsafe-inline/);
});

test("H3: the bridge page has connect-src 'self' only; the sandbox worker has no network and no children", () => {
  const bridge = csp("/bridge/action-bridge.html");
  assert.deepEqual(sources(bridge, "connect-src"), ["'self'"]);
  assert.doesNotMatch(bridge, /https?:/);
  const worker = csp("/runtime/sandbox-worker.js");
  for (const name of ["default-src", "connect-src", "worker-src"]) assert.deepEqual(sources(worker, name), ["'none'"], name);
});

test("H4: images, fonts, forms, base and objects are pinned; frames are this site and the listed sites only; the page is not framed", () => {
  for (const url of pageUrls) {
    const policy = csp(url);
    assert.deepEqual(sources(policy, "img-src"), ["'self'", "data:"], url);
    assert.deepEqual(sources(policy, "font-src"), ["'self'"], url);
    assert.deepEqual(sources(policy, "form-action"), ["'self'"], url);
    assert.deepEqual(sources(policy, "base-uri"), ["'none'"], url);
    assert.deepEqual(sources(policy, "object-src"), ["'none'"], url);
    assert.deepEqual(sources(policy, "frame-src"), ["'self'", ...PEERS], url);
    assert.deepEqual(sources(policy, "frame-ancestors"), ["'none'"], url);
  }
});

test("no URL matches two rules that set the same header (Cloudflare would join the values)", () => {
  for (const url of [...pageUrls, "/bridge/action-bridge.html", "/runtime/sandbox-worker.js", "/agent-manifest.json", "/steward.network.json", "/js/assistant.js"]) {
    for (const [name, values] of headersOf(url)) assert.equal(values.length, 1, `${url} gets ${name} from ${values.length} rules`);
  }
});

test("H6: every page and the bridge page enforce Trusted Types with exactly their policy names (the pages add the input extensions': ss-head, ss-voice)", () => {
  for (const url of HTML_URLS) {
    assert.deepEqual(sources(csp(url), "require-trusted-types-for"), ["'script'"], url);
    assert.deepEqual(sources(csp(url), "trusted-types"), url.startsWith("/bridge/") ? ["agentify-website", "ss-audit-axe"] : ["agentify-website", "ss-audit-axe", "ss-head", "ss-voice"], url);
  }
});

test("H9: the home page may use the camera and microphone for itself only (D-150 voice, D-151 head pointer); the privacy page and every other URL keep them off", () => {
  const policy = (url) => headersOf(url).get("permissions-policy")?.[0];
  for (const url of ["/", "/index", "/index.html"]) assert.equal(policy(url), "camera=(self), microphone=(self)", url);
  for (const url of ["/privacy", "/privacy.html"]) assert.equal(policy(url), "camera=(), microphone=()", url);
  for (const url of pageUrls) {
    const value = policy(url);
    assert.match(value, /^camera=\((?:self)?\), microphone=\((?:self)?\)$/, `${url}: only 'self' or nothing may use a device`);
    assert.doesNotMatch(value, /\*|https?:/, `${url}: no other origin may use a device`);
  }
  // The hidden bridge frame and the sandbox worker never ask for a device, so they set no policy of their own.
  for (const url of ["/bridge/action-bridge.html", "/runtime/sandbox-worker.js"]) assert.equal(policy(url), undefined, url);
});

// B8's public pages, linked from the footer on the hotel's origin (scratchpad/integration/b8/shell-hook.txt 1d).
const EVIDENCE = ["conformance.html", "accessibility.html", "licenses.html"];

test("H7: no page opens a connection early, runs inline script or loads anything from another origin; a link to a listed site, or to the hotel's public evidence pages, is the one exception", () => {
  for (const file of pages) {
    const html = readText(file);
    assert.doesNotMatch(html, /<link\b[^>]*\brel="?(?:preconnect|dns-prefetch|prefetch|preload|prerender|modulepreload)/i, `${file}: a resource hint opens a connection`);
    assert.doesNotMatch(html, /<script\b(?![^>]*\ssrc=)/i, `${file}: inline script`);
    assert.doesNotMatch(html, /\son[a-z]+="|javascript:/i, `${file}: inline handler or javascript: URL`);
    for (const [, tag, attr, url] of html.matchAll(/<(\w+)\b[^>]*?\s(src|href|action|poster|srcset)="([^"]*)"/g)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) {
        // Steward's own design: a plain <a href> to a listed site's home page, so the visitor can open it themselves.
        assert.ok(tag === "a" && attr === "href" && PEERS.some((origin) => url === `${origin}/` || EVIDENCE.some((page) => url === `${origin}/${page}`)), `${file}: ${url} is not a path on this site or a link to a listed site`);
      }
    }
  }
});

test("H8: the manifest names the hosted Otari router (D-105), and no public file holds a key-shaped string (F1)", () => {
  const manifest = readJson("agent-manifest.json");
  assert.equal(manifest.llm_router.byok_router, "https://api.otari.ai/api/v1");
  assert.equal(manifest.llm_router.base_url, "/llm/v1");
  assert.equal(manifest.deployment.direct_byok, true);
  const KEY_SHAPES = /\b(?:otk_|sk-or-|sk-ant-|gsk_|hf_)[A-Za-z0-9_-]{12,}|\bsk-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{30,}/;
  for (const file of ["agent-manifest.json", "steward.network.json", "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json", "bridge/agent-manifest.json", "data/peers.json", "data/byok-origins.json"]) {
    assert.doesNotMatch(readText(file), KEY_SHAPES, `${file} holds a key-shaped string`);
  }
});
