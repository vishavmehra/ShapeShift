// _headers (Cloudflare Pages): the security policy the pages need to run the reference runtime, the
// bridge page other sites frame, and the public discovery files they read. Models Cloudflare's matching
// as documented: "*" is a splat, every matching rule applies, and a header set by several rules is
// joined with a comma, so no URL may match two rules that set the same header.
// What a real deployment does is marked VERIFY IN CLOUDFLARE in _headers; this test cannot prove it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readText } from "./load-site.js";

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
const DISCOVERY = [
  "/agent-manifest.json", "/harbour_taxis.network.json", "/links.json", "/agent-mcp.json",
  "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json",
];
const AUDIT_POLICY = readFileSync(join(siteDir, "../../packages/core/src/audit/dom-sandbox.ts"), "utf8").match(/createPolicy\('([^']+)'/)?.[1];
const csp = (url) => headersOf(url).get("content-security-policy")?.[0];
/** D-104, D-104a: where a visitor's own key may go. Each preset and Connect button of the runtime's panel calls its origin directly. */
const BYOK_ORIGINS = [
  "https://api.otari.ai", "https://eu.api.otari.ai", "https://openrouter.ai",
  "https://generativelanguage.googleapis.com", "https://api.openai.com", "https://api.groq.com", "https://api.anthropic.com",
];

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

test("every page, with and without .html, and the home page get the one page policy", () => {
  const policies = new Set();
  for (const url of pageUrls) {
    const policy = csp(url);
    assert.ok(policy, `${url} has no Content-Security-Policy`);
    assert.equal(headersOf(url).get("x-content-type-options")?.[0], "nosniff", url);
    assert.equal(headersOf(url).get("referrer-policy")?.length, 1, url);
    policies.add(policy);
  }
  assert.equal(policies.size, 1, "pages differ in their policy");
});

/** D-26, D-150, D-151, D-154 (the same as the hotel's): the pages that can mount the engine run WebAssembly (MediaPipe, ONNX Runtime)
 * and start the head and voice chunks through two more Trusted Types policies. The bridge page runs no engine and keeps the original two. */
const WASM = "'wasm-unsafe-eval'";
const INPUT_POLICIES = ["ss-head", "ss-voice"];
const policyNames = (path) => (path.startsWith("/bridge/") ? ["agentify-website", AUDIT_POLICY] : ["agentify-website", AUDIT_POLICY, ...INPUT_POLICIES]);

test("the page policy fits the runtime and names no other origin", () => {
  const policy = csp("/");
  const directives = new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
  // The runtime's own Trusted Types policy name (runtime/trusted-types.js, read only).
  const runtimeName = readText("runtime/trusted-types.js").match(/createPolicy\("([^"]+)"/)?.[1];
  assert.equal(runtimeName, "agentify-website");
  assert.deepEqual(directives.get("trusted-types"), [runtimeName, AUDIT_POLICY, ...INPUT_POLICIES]);
  assert.deepEqual(directives.get("require-trusted-types-for"), ["'script'"]);
  assert.deepEqual(directives.get("script-src"), ["'self'", WASM], "no inline or eval script; WebAssembly only for the input chunks");
  assert.deepEqual(directives.get("worker-src"), ["'self'"], "the sandbox worker starts from this origin");
  // D-104a: exactly the seven BYOK provider origins the runtime sends a key or Connect sign-in to, and no other.
  assert.deepEqual(directives.get("connect-src"), ["'self'", ...BYOK_ORIGINS], "/llm/v1 is same-origin; the rest are BYOK providers");
  assert.deepEqual(directives.get("object-src"), ["'none'"]);
  assert.deepEqual(directives.get("frame-ancestors"), ["'none'"], "the pages are not framed");
  // ui.js builds a <style> element and style="" attributes, so styles need unsafe-inline, nothing else.
  assert.deepEqual(directives.get("style-src"), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(policy.match(/https?:\/\/[^\s;]+/g), BYOK_ORIGINS, "an origin other than the BYOK providers is allowed");
  assert.doesNotMatch(policy, /\*|(?<!wasm-)unsafe-eval/, "a wildcard or eval is allowed");
  assert.deepEqual(directives.get("frame-src"), ["'self'"], "no peer is framed from the taxi service's pages");
  assert.deepEqual(directives.get("img-src"), ["'self'", "data:"]);
});

test("every rule that enforces Trusted Types lists the runtime's policy and the audit sandbox's (D-77)", () => {
  // SHAPESHIFT's audit sandbox creates its own policy (packages/core/src/audit/dom-sandbox.ts, read only).
  // A name missing from the list makes createPolicy throw, and the live audit fails.
  assert.equal(AUDIT_POLICY, "ss-audit-axe");
  const enforcing = rules.filter((rule) => rule.headers.has("content-security-policy") && /require-trusted-types-for/.test(rule.headers.get("content-security-policy")));
  assert.ok(enforcing.length >= 5, `only ${enforcing.length} rules enforce Trusted Types`);
  for (const rule of enforcing) {
    const names = rule.headers.get("content-security-policy").match(/trusted-types ([^;]+)/)?.[1].trim().split(/\s+/);
    assert.deepEqual(names, policyNames(rule.path), `${rule.path} lists ${names}`);
  }
});

test("the pages allow the camera and microphone for their own origin only (D-150, D-151), and the bridge sets no Permissions-Policy", () => {
  for (const url of pageUrls) assert.deepEqual(headersOf(url).get("permissions-policy"), ["camera=(self), microphone=(self)"], url);
  assert.equal(headersOf("/bridge/action-bridge.html").has("permissions-policy"), false);
});

test("the bridge keeps connect-src to this origin: no key is used there (least privilege)", () => {
  assert.match(csp("/bridge/action-bridge.html"), /connect-src 'self';/);
  assert.doesNotMatch(csp("/bridge/action-bridge.html"), /https?:/);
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
  assert.equal(headersOf("/data/taxi.json").has("access-control-allow-origin"), false);
});

// docs/performance.md 9D (T-745's sibling, PF-25-taxi): the plans and attestations may be five minutes old; the engine files are
// revalidated on every visit; no page gets a Cache-Control rule (Cloudflare Pages' own default revalidates it).
test("caching: attest/ is public for five minutes, shapeshift/ is revalidated, and no page has a cache rule", () => {
  const attest = urls.filter((url) => url.startsWith("/attest/"));
  assert.ok(attest.length >= 2, "the taxi ships plans: attest/build.json and attest/plans.json");
  for (const url of attest) assert.deepEqual(headersOf(url).get("cache-control"), ["public, max-age=300"], url);
  const engine = urls.filter((url) => url.startsWith("/shapeshift/"));
  assert.ok(engine.length > 0, "the engine folder is there");
  for (const url of engine) assert.deepEqual(headersOf(url).get("cache-control"), ["no-cache"], url);
  for (const url of pageUrls) assert.equal(headersOf(url).has("cache-control"), false, `${url}: a page has no Cache-Control rule`);
});
