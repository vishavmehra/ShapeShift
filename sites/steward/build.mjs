#!/usr/bin/env node
// Rebuilds everything generated from data/peers.json, the copy and the HOCON:
//   node sites/steward/build.mjs
// The pages and _headers (src/render.js), then steward.network.json and the discovery files with the pinned
// skill. Needs the pinned clone at AGENTIC_WEB_CLONE (default .cache/agentic-web at the repository root).
// Only production origins are in any of these files (D-134). To run against local sites, serve the folder
// with tools/serve-site.mjs, tests/support/serve.mjs or `npm run dev:mock`, which swap the origins when they
// serve, and rebuild nothing.
import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAll } from "./src/render.js";
import { loadContext } from "./src/context.js";

const here = dirname(fileURLToPath(import.meta.url));
for (const [file, text] of Object.entries(renderAll(loadContext()))) writeFileSync(join(here, file), text);

const clone = resolve(here, "../..", process.env.AGENTIC_WEB_CLONE ?? ".cache/agentic-web");
const build = join(clone, "skills/agentify-website/scripts/build_network.mjs");
const run = spawnSync(process.execPath, [build, "steward.hocon", "--manifest", "agent-manifest.json"], { cwd: here, encoding: "utf8" });
process.stdout.write(run.stdout ?? "");
process.stderr.write(run.stderr ?? "");
process.exit(run.status ?? 1);
