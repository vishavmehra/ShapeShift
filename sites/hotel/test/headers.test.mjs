// _headers (Cloudflare Pages): the security policy the pages need to run the reference runtime, the
// bridge page other sites frame, and the public discovery files they read. Models Cloudflare's matching
// as documented: "*" is a splat, every matching rule applies, and a header set by several rules is
// joined with a comma, so no URL may match two rules that set the same header.
// What a real deployment does is marked VERIFY IN CLOUDFLARE in _headers; this test cannot prove it.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readText } from "./site_harness.mjs";

const siteDir = fileURLToPath(new URL("../", import.meta.url));

/** Rules in file order: { path, headers: Map(name -> value) }. Comment lines start with "#". */
function parse(text) {
  const rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.push({ path: line.trim(), headers: new Map() });
    else {
      const at = line.indexOf(":");
      rules.at(-1).headers.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
    }
  }
  return rules;
}
const matches = (rule, url) => new RegExp(`^${rule.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(url);
const rulesFor = (url) => rules.filter((rule) => matches(rule, url));
/** The headers a URL gets: one value per header name when exactly one rule sets it. */
const headersOf = (url) => {
  const seen = new Map();
  for (const rule of rulesFor(url)) for (const [name, value] of rule.headers) seen.set(name, [...(seen.get(name) ?? []), value]);
  return seen;
};

const text = readText("_headers");
const rules = parse(text);

// Every URL the site serves, with the extensionless form of each page, plus "/" for the home page.
function walk(dir) {
  return readdirSync(join(siteDir, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`.replace(/^\//, "");
    if (entry.isDirectory()) return path === "test" ? [] : walk(path);
    return [path];
  });
}
const urls = walk("")
  .filter((file) => file !== "_headers")
  .flatMap((file) => (file.endsWith(".html") ? [`/${file}`, `/${file.slice(0, -5)}`] : [`/${file}`]))
  .concat("/");
const pages = readdirSync(siteDir).filter((file) => file.endsWith(".html"));
const pageUrls = pages.flatMap((file) => [`/${file}`, `/${file.slice(0, -5)}`]).concat("/");
/**
 * T-157, D-151: 'wasm-unsafe-eval' belongs only on the pages that can load the voice or head chunk. The chunks are named in the
 * page glue (js/shaped-start.js) and a page reaches that file only through its own <script src> and the imports those make
 * (static, dynamic or bare, relative paths), so the test reads exactly that, and a page that gains the engine fails until its rule
 * has the keyword. `read(path)` gives a file's text, or undefined when there is no such file.
 */
const CHUNK_NAME = /shapeshift-(?:voice|head)\.js/;
const SCRIPT_SRC = /<script\b[^>]*\ssrc="([^"#?]+)"/g;
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.js)["']/g;
function reachesChunk(start, read) {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const code = read(file);
    if (code === undefined) continue;
    if (CHUNK_NAME.test(code)) return true;
    for (const [, spec] of code.matchAll(RELATIVE_IMPORT)) queue.push(posix.join(posix.dirname(file), spec));
  }
  return false;
}
const readIfThere = (file) => (existsSync(join(siteDir, file)) ? readText(file) : undefined);
const loaded = new Map();
const loadsChunks = (page) => {
  if (!loaded.has(page)) loaded.set(page, [...readText(page).matchAll(SCRIPT_SRC)].some(([, src]) => reachesChunk(posix.normalize(src), readIfThere)));
  return loaded.get(page);
};
/** The page file a page URL serves: "/" is index.html, "/x" and "/x.html" are x.html. */
const pageFileOf = (url) => (url === "/" ? "index.html" : url.endsWith(".html") ? url.slice(1) : `${url.slice(1)}.html`);
/** A rule can serve a page that loads the chunks. */
const mayLoadChunks = (rule) => pageUrls.some((url) => matches(rule, url) && loadsChunks(pageFileOf(url)));
const DISCOVERY = [
  "/agent-manifest.json", "/seabreeze_hotel.network.json", "/links.json", "/agent-mcp.json",
  "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json",
];
const AUDIT_POLICY = readFileSync(join(siteDir, "../../packages/core/src/audit/dom-sandbox.ts"), "utf8").match(/createPolicy\('([^']+)'/)?.[1];
const csp = (url) => headersOf(url).get("content-security-policy")?.[0];
/** D-104, D-104a: where a visitor's own key may go. Each preset and Connect button of the runtime's panel calls its origin directly. */
const BYOK_ORIGINS = [
  "https://api.otari.ai", "https://eu.api.otari.ai", "https://openrouter.ai",
  "https://generativelanguage.googleapis.com", "https://api.openai.com", "https://api.groq.com", "https://api.anthropic.com",
];

/** D-26, D-151, D-154 (the opt-in head pointer) and D-150 (opt-in voice): the pages that mount the engine run WebAssembly
 * (MediaPipe, ONNX Runtime) and start their chunks through two more Trusted Types policies. Nothing else about the page policy changes. */
const WASM = "'wasm-unsafe-eval'";
const INPUT_POLICIES = ["ss-head", "ss-voice"];
/** The Trusted Types names a rule must list: the bridge page runs no engine, so it keeps the original two. */
const policyNames = (path) => (path.startsWith("/bridge/") ? ["agentify-website", AUDIT_POLICY] : ["agentify-website", AUDIT_POLICY, ...INPUT_POLICIES]);

test("_headers is within Cloudflare's limits and keeps its VERIFY IN CLOUDFLARE notes", () => {
  assert.ok(rules.length <= 100, `${rules.length} rules (limit 100)`);
  for (const line of text.split("\n")) assert.ok(line.length <= 2000, `a line has ${line.length} characters (limit 2000)`);
  assert.ok((text.match(/^# VERIFY IN CLOUDFLARE:/gm) ?? []).length >= 3);
  for (const rule of rules) assert.ok((rule.path.match(/\*/g) ?? []).length <= 1, `${rule.path} has more than one splat`);
});

test("no URL matches two rules that set the same header (Cloudflare would join the values)", () => {
  for (const url of urls) {
    for (const [name, values] of headersOf(url)) assert.equal(values.length, 1, `${url} gets ${name} from ${values.length} rules`);
  }
});

test("every page, with and without .html, and the home page get the page policy; only a page that can load the voice or head chunk allows 'wasm-unsafe-eval' (T-157, D-151)", () => {
  const withWasm = csp("/");
  const without = withWasm.replace(` ${WASM}`, "");
  assert.notEqual(without, withWasm, "the home page policy has no 'wasm-unsafe-eval' to take away");
  assert.ok(loadsChunks("index.html"), "the home page is the page that mounts the engine and names the chunks");
  assert.ok(pages.filter((page) => !loadsChunks(page)).length >= 8, "the other pages load no chunk, so they do not need the keyword");
  const policies = new Set();
  for (const url of pageUrls) {
    const policy = csp(url);
    assert.ok(policy, `${url} has no Content-Security-Policy`);
    assert.equal(headersOf(url).get("x-content-type-options")?.[0], "nosniff", url);
    assert.equal(headersOf(url).get("referrer-policy")?.length, 1, url);
    assert.equal(policy, loadsChunks(pageFileOf(url)) ? withWasm : without, `${url}: the policy must be the page policy ${loadsChunks(pageFileOf(url)) ? "with" : "without"} 'wasm-unsafe-eval'`);
    policies.add(policy);
  }
  assert.deepEqual([...policies].sort(), [without, withWasm].sort(), "pages differ in their policy beyond that one keyword");
});

test("T-157: the finder follows a page's imports to the chunk and invents none (negative control)", () => {
  const files = {
    "js/a.js": 'import { x } from "./b.js";',
    "js/b.js": 'export const load = () => import("../shapeshift/c.js");',
    "shapeshift/c.js": 'const voice = "shapeshift/shapeshift-voice.js";',
    "js/plain.js": 'import "./loop.js"; import x from "https://elsewhere.example/shapeshift-voice-not-ours.js";',
    "js/loop.js": 'import "./plain.js"; // a cycle, and nothing else',
  };
  const read = (file) => files[file];
  assert.equal(reachesChunk("js/a.js", read), true, "found through a static and then a dynamic import");
  assert.equal(reachesChunk("js/plain.js", read), false, "a cycle with no chunk finds none, and an absolute URL is not followed");
  assert.equal(reachesChunk("js/missing.js", read), false, "a script that is not there finds none");
  assert.ok(CHUNK_NAME.test("shapeshift/shapeshift-head.js") && !CHUNK_NAME.test("shapeshift/shapeshift.js"), "the engine alone is not a chunk");
});

test("the page policy fits the runtime and names no other origin", () => {
  const policy = csp("/");
  const directives = new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
  // The runtime's own Trusted Types policy name (runtime/trusted-types.js, read only).
  const runtimeName = readText("runtime/trusted-types.js").match(/createPolicy\("([^"]+)"/)?.[1];
  assert.equal(runtimeName, "agentify-website");
  assert.deepEqual(directives.get("trusted-types"), [runtimeName, AUDIT_POLICY, ...INPUT_POLICIES]);
  assert.deepEqual(directives.get("require-trusted-types-for"), ["'script'"]);
  assert.deepEqual(directives.get("script-src"), ["'self'", WASM], "no inline or eval script; WebAssembly only (D-26, D-154)");
  assert.deepEqual(directives.get("worker-src"), ["'self'"], "the sandbox worker starts from this origin");
  // D-104a: exactly the seven BYOK provider origins the runtime sends a key or Connect sign-in to, and no other.
  assert.deepEqual(directives.get("connect-src"), ["'self'", ...BYOK_ORIGINS], "/llm/v1 is same-origin; the rest are BYOK providers");
  assert.deepEqual(directives.get("object-src"), ["'none'"]);
  assert.deepEqual(directives.get("frame-ancestors"), ["'none'"], "the pages are not framed");
  // ui.js builds a <style> element and style="" attributes, so styles need unsafe-inline, nothing else.
  assert.deepEqual(directives.get("style-src"), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(policy.match(/https?:\/\/[^\s;]+/g), BYOK_ORIGINS, "an origin other than the BYOK providers is allowed");
  assert.doesNotMatch(policy, /\*|(?<!wasm-)unsafe-eval/, "a wildcard or eval is allowed");
  assert.deepEqual(directives.get("frame-src"), ["'self'"], "no peer is framed from the hotel's pages");
  assert.deepEqual(directives.get("img-src"), ["'self'", "data:"]);
});

test("every rule that enforces Trusted Types lists the runtime's policy and the audit sandbox's (D-77)", () => {
  // SHAPESHIFT's audit sandbox creates its own policy (packages/core/src/audit/dom-sandbox.ts, read only).
  // A name missing from the list makes createPolicy throw, and the live audit fails.
  assert.equal(AUDIT_POLICY, "ss-audit-axe");
  const enforcing = rules.filter((rule) => rule.headers.has("content-security-policy") && /require-trusted-types-for/.test(rule.headers.get("content-security-policy")));
  assert.ok(enforcing.length >= 8, `only ${enforcing.length} rules enforce Trusted Types`);
  for (const rule of enforcing) {
    const names = rule.headers.get("content-security-policy").match(/trusted-types ([^;]+)/)?.[1].trim().split(/\s+/);
    assert.deepEqual(names, policyNames(rule.path), `${rule.path} lists ${names}`);
  }
});

test("the sandbox worker keeps the policy the runtime says it needs", () => {
  const needed = readText("runtime/sandbox-worker.js").match(/Serve runtime\/sandbox-worker\.js with: (default-src .+?)\. "/)?.[1];
  assert.ok(needed, "the runtime no longer states the worker policy");
  assert.equal(csp("/runtime/sandbox-worker.js"), needed);
  assert.equal(rulesFor("/runtime/sandbox-worker.js").length, 1);
});

test("the bridge page can be framed by the sites that call it, and needs no CORS", () => {
  for (const url of urls.filter((u) => u.startsWith("/bridge/"))) {
    const headers = headersOf(url);
    assert.doesNotMatch(csp(url), /frame-ancestors/, `${url} cannot be framed`);
    assert.ok(!headers.has("x-frame-options"), `${url} sends X-Frame-Options`);
    assert.ok(!headers.has("access-control-allow-origin"), `${url} sends a CORS header`);
    assert.match(csp(url), /script-src 'self'/);
  }
  assert.ok(urls.includes("/bridge/action-bridge.html"));
});

test("CORS is open on the public discovery files and nowhere else", () => {
  const open = urls.filter((url) => headersOf(url).get("access-control-allow-origin")?.[0] === "*").sort();
  assert.deepEqual(open, DISCOVERY.slice().sort());
  for (const url of urls) {
    const value = headersOf(url).get("access-control-allow-origin");
    if (value) assert.deepEqual(value, ["*"], url);
  }
  for (const url of DISCOVERY) assert.ok(urls.includes(url), `${url} is not a file of the site`);
  assert.equal(headersOf("/data/rooms.json").has("access-control-allow-origin"), false);
});

// ---------------------------------------------------------------------------------------------------------
// H1 to H8 (security review 2026-12-21b): the key and the origin policy, pinned so a later edit cannot loosen
// them quietly. The seven BYOK origins are the only origins a page may call besides itself (D-104a).
// ---------------------------------------------------------------------------------------------------------
const sources = (policy, name) => policy.split(";").map((part) => part.trim().split(/\s+/)).find(([n]) => n === name)?.slice(1);
const pageUrlsOf = pageUrls;
const HTML_URLS = [...pageUrlsOf, "/bridge/action-bridge.html"];
const htmlRules = rules.filter((rule) => HTML_URLS.some((url) => matches(rule, url)) && rule.headers.has("content-security-policy"));

test("H1: the runtime pages' connect-src is 'self' and the seven providers, as bare origins, nothing else", () => {
  for (const url of pageUrlsOf) {
    const connect = sources(csp(url), "connect-src");
    assert.deepEqual(connect, ["'self'", ...BYOK_ORIGINS], url);
    for (const source of connect.filter((s) => s !== "'self'")) {
      const parsed = new URL(source);
      assert.equal(parsed.protocol, "https:", `${source} is not https`);
      assert.equal(parsed.origin, source, `${source} is not a bare origin (path, port or trailing slash)`);
      assert.equal(parsed.port, "", `${source} names a port`);
    }
    for (const bad of ["*", "https:", "http:", "ws:", "wss:", "data:", "blob:"]) assert.ok(!connect.includes(bad), `${url} allows ${bad}`);
  }
});

test("H2: script-src is exactly 'self' on every rule that sets one, except the sandbox worker's blob module", () => {
  const withScript = rules.filter((rule) => /script-src/.test(rule.headers.get("content-security-policy") ?? ""));
  assert.ok(withScript.length >= 9);
  for (const rule of withScript) {
    const script = sources(rule.headers.get("content-security-policy"), "script-src");
    const special = rule.path === "/runtime/sandbox-worker.js" || rule.path.startsWith("/bridge/");
    if (!special) assert.ok(pageUrls.some((url) => matches(rule, url)), `${rule.path} matches no page`);
    // T-157: the keyword is on the rules whose pages can load the voice or head chunk, and on no other page rule.
    const expected = rule.path === "/runtime/sandbox-worker.js" ? ["blob:"] : special ? ["'self'"] : mayLoadChunks(rule) ? ["'self'", WASM] : ["'self'"];
    assert.deepEqual(script, expected, rule.path);
  }
  assert.deepEqual(withScript.filter((rule) => (rule.headers.get("content-security-policy") ?? "").includes(WASM)).map((rule) => rule.path).sort(), ["/", "/index*"], "the home page is the only page with the keyword today");
  assert.doesNotMatch(text, /(?<!wasm-)unsafe-eval|strict-dynamic|script-src[^;]*unsafe-inline/);
});

test("H3: the bridge rule has connect-src 'self' only, and the sandbox worker has no network and no children", () => {
  const bridge = csp("/bridge/action-bridge.html");
  assert.deepEqual(sources(bridge, "connect-src"), ["'self'"]);
  assert.doesNotMatch(bridge, /https?:/);
  const worker = csp("/runtime/sandbox-worker.js");
  assert.deepEqual(sources(worker, "default-src"), ["'none'"]);
  assert.deepEqual(sources(worker, "connect-src"), ["'none'"]);
  assert.deepEqual(sources(worker, "worker-src"), ["'none'"]);
});

test("H4: images, fonts, forms, base and objects are pinned, and nothing may be framed beyond this site", () => {
  for (const url of pageUrlsOf) {
    const policy = csp(url);
    assert.deepEqual(sources(policy, "img-src"), ["'self'", "data:"], url);
    assert.deepEqual(sources(policy, "font-src"), ["'self'"], url);
    assert.deepEqual(sources(policy, "form-action"), ["'self'"], url);
    assert.deepEqual(sources(policy, "base-uri"), ["'none'"], url);
    assert.deepEqual(sources(policy, "object-src"), ["'none'"], url);
    assert.deepEqual(sources(policy, "frame-src"), ["'self'"], url);
  }
});

test("H5: every site's page policy has the same seven origins, and a peer's origin only where the manifest declares that peer", () => {
  const sites = readdirSync(join(siteDir, ".."), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(siteDir, "..", entry.name, "_headers")) && existsSync(join(siteDir, "..", entry.name, "agent-manifest.json")))
    .map((entry) => entry.name);
  assert.ok(sites.includes("hotel") && sites.includes("steward"), `sites with headers: ${sites}`);
  for (const name of sites) {
    const dir = join(siteDir, "..", name);
    const siteRules = parse(readFileSync(join(dir, "_headers"), "utf8"));
    const peers = JSON.parse(readFileSync(join(dir, "agent-manifest.json"), "utf8")).allowed_peers;
    const pageRules = siteRules.filter((rule) => ["/", "/index*"].includes(rule.path));
    assert.equal(pageRules.length, 2, `${name}: no page rules`);
    for (const rule of pageRules) {
      const policy = rule.headers.get("content-security-policy");
      assert.deepEqual(sources(policy, "connect-src"), ["'self'", ...BYOK_ORIGINS, ...peers], `${name} ${rule.path}`);
      assert.deepEqual(sources(policy, "frame-src"), ["'self'", ...peers], `${name} ${rule.path}`);
      assert.deepEqual(sources(policy, "script-src"), ["hotel", "taxi", "steward"].includes(name) ? ["'self'", WASM] : ["'self'"], name); // the hotel mounts the input chunks; the taxi and the steward allow them ahead of wiring (their own headers tests pin that)
    }
  }
});

test("H6: every page and the bridge page enforce Trusted Types with exactly their policy names (the pages add ss-head and ss-voice)", () => {
  assert.ok(htmlRules.length >= 8);
  for (const url of HTML_URLS) {
    const policy = csp(url);
    assert.deepEqual(sources(policy, "require-trusted-types-for"), ["'script'"], url);
    assert.deepEqual(sources(policy, "trusted-types"), policyNames(url), url);
  }
});

test("H7: no page opens a connection early, runs inline script or loads anything from another origin", () => {
  for (const file of pages) {
    const html = readText(file);
    assert.doesNotMatch(html, /<link\b[^>]*\brel="?(?:preconnect|dns-prefetch|prefetch|preload|prerender|modulepreload)/i, `${file}: a resource hint opens a connection`);
    assert.doesNotMatch(html, /<script\b(?![^>]*\ssrc=)/i, `${file}: inline script`);
    assert.doesNotMatch(html, /\son[a-z]+="|javascript:/i, `${file}: inline handler or javascript: URL`);
    for (const [, url] of html.matchAll(/\s(?:src|href|action|poster|srcset)="([^"]*)"/g)) {
      assert.doesNotMatch(url, /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i, `${file}: ${url} is not a path on this site`);
    }
  }
});

test("H8: the manifest names the hosted Otari router (D-105), and no public file holds a key-shaped string (F1)", () => {
  const manifest = JSON.parse(readText("agent-manifest.json"));
  assert.equal(manifest.llm_router.byok_router, "https://api.otari.ai/api/v1");
  assert.equal(manifest.llm_router.base_url, "/llm/v1", "the default router is this site's own proxy");
  assert.equal(manifest.deployment.direct_byok, true);
  const KEY_SHAPES = /\b(?:otk_|sk-or-|sk-ant-|gsk_|hf_)[A-Za-z0-9_-]{12,}|\bsk-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{30,}/;
  for (const file of ["agent-manifest.json", "seabreeze_hotel.network.json", "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json", "bridge/agent-manifest.json"]) {
    assert.doesNotMatch(readText(file), KEY_SHAPES, `${file} holds a key-shaped string`);
  }
});
