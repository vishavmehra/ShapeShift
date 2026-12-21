# SHAPESHIFT

**Personal, verified interfaces for the Open Agentic Web — simpler, never less.**

SHAPESHIFT personalises agentic websites for the person using them, above an accessible baseline. On the [Open Agentic Web](https://github.com/cognizant-ai-labs/agentic-web), a site publishes what it can *do* — typed actions with schemas and effect levels — separately from how it *looks*. SHAPESHIFT computes a presentation for one person from those declarations, proves every screen before showing it, and leaves the site's own actions, validation and confirmation untouched.

> Status: in active development for the Open Agentic Web Challenge (submission deadline 2027-01-11). Items marked "planned" are not built yet.

---

## Why

- Most of the web still fails basic accessibility checks.
- Even an accessible page is built for an average user. One page cannot be one-step for someone with memory loss, spoken and in Hindi for an older reader, and lean and fast for a screen-reader power user, all at once.
- Accessibility overlays patch markup built for someone else and have not worked.

SHAPESHIFT takes a different route: **the original page stays accessible and one step away; SHAPESHIFT works above that floor.**

## Two ways to use it

| Mode | Who installs it | What it does |
| --- | --- | --- |
| **Steward mode** (planned, not built yet) | The visitor | The design: the visitor's own agent (itself an agentic site) calls a listed agentic site as a peer, after a consent card, and renders that site's answers in the visitor's chosen form. The site installs nothing. It gets at most a preset label such as `large-simple` (nothing if sharing is off), plus what any website already sees: your IP address, your browser and the page you came from. |
| **Site mode** (in progress) | The site owner | One script and a flow file. Visitors get direct actions with no model in the loop, adapted confirmations and per-screen audit evidence. The engine runs the demo hotel's booking in tests; the hotel's own pages do not load it yet. |

## How it works

- **Deterministic core, agents at the edges.** A flow graph describes the site's steps and runs every tap with zero model calls. Agents handle only open-ended language: free speech, questions and cross-site calls. Inferring the graph from the site's action schemas (`shapeshift infer`) is planned; the hotel's graph is not produced by the command line tool yet.
- **Ability-based layout.** A solver in the SUPPLE tradition computes screens from a person's pointing ability (Fitts' and Hick–Hyman laws).
- **Searched and signed layouts (planned, not built yet).** The plan is to find layouts for known steps at build time with MAP-Elites (a quality-diversity evolutionary search), audit them, and ship them with Ed25519-signed audit records. The engine's audit code exists; the build-time search and the signing step do not.
- **Design rules the code is written to enforce.** Models never write markup, and a model never decides or performs a booking or any other change: the flow graph and the site's own confirmation do. Prices, dates and other commitment text are fixed copy that a model cannot reword, and names and other personal details are kept out of prompts (they stay in an on-device vault and reach actions only as `sly_data`). Eight compiler invariants are checked in code and property-tested, including information parity ("simpler, never less") and honest labels. We have not proved that no path breaks these rules, and the checks cover only the screens SHAPESHIFT builds.
- **Audited.** Each screen is audited with axe-core in a sandboxed frame before it is shown. Runs with real screen readers (VoiceOver, NVDA) are planned and have not been done yet; automated tools catch only part of the problems.
- **The runtime stays untouched.** SHAPESHIFT uses only public seams of the reference runtime; CI proves the runtime files are byte-identical to upstream.

## Privacy

- The needs profile stays on the device. It is never sent to a model, a site or our servers.
- Sites and models get at most a preset label such as `large-simple` (nothing if sharing is off), sent visibly and only after consent. Sites also see what any website already sees: your IP address, your browser and the page you came from. They never get the needs profile or ability values.
- By design, name and email are never put in a prompt; they go only to the site you book with, as in any booking. A question you type is sent to an AI service to answer it; we do not keep it, and the service's own data terms apply.
- Planned, not built yet: voice and camera input. Both are meant to run on the device and only when the person turns them on.
- SHAPESHIFT never detects or fingerprints assistive technology.

## What we never claim

SHAPESHIFT does not make a site "compliant". We publish measured results: automated audit results per screen, screen-reader transcripts, and what automated tools cannot check.

## Repository layout

```
packages/core     SHAPESHIFT engine (browser, ES modules)
packages/cli      shapeshift infer | lint | build | audit (a stub; planned, not built yet)
packages/proxy    same-origin model proxy (Cloudflare Pages Functions + Durable Object)
sites/steward     the visitor's Steward (an agentic site); planned, not built yet
sites/hotel       demo hotel (Site mode)
sites/taxi        demo taxi partner (a peer site)
tests/            end-to-end (three browser engines) and runtime-seam tests; screen-reader, regression and fault-injection suites are planned
tools/            runtime integrity, static guards, build and CI scripts, git hooks
```

## Getting started

```bash
npm ci
npm run check        # types, lint, unit and property tests
bash tools/fetch-upstream.sh .cache/agentic-web   # the pinned reference-runtime clone that sites:build needs
npm run sites:build  # build the engine bundle and the sites' agent networks with the spec's agentify-website skill
npm run dev:mock -w @shapeshift/proxy   # the hotel on http://localhost:8881, model proxy in mock mode
```

In progress, not available yet: bring your own model key.

## Acknowledgements

- The Open Agentic Web spec and reference runtime by Cognizant AI Lab and contributors.
- Ability-based interface research by Gajos, Wobbrock and Weld (SUPPLE, SUPPLE++).
- axe-core, Playwright and the other open-source projects in the package files.

## Licence

MIT — see [LICENSE](LICENSE).

The vendored reference runtime in `sites/*/runtime/` is © Cognizant AI Labs under the Apache License 2.0 (its own `LICENSE.txt` ships beside it) and is kept byte-identical to the pinned upstream commit.
