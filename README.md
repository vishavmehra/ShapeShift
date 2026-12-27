# SHAPESHIFT

**Personal, verified interfaces for the Open Agentic Web — simpler, never less.**

[![ci](https://github.com/vishavmehra/ShapeShift/actions/workflows/ci.yml/badge.svg)](https://github.com/vishavmehra/ShapeShift/actions/workflows/ci.yml) The badge shows the latest run of the `ci` workflow on `main`. What each job covers is in `.github/workflows/ci.yml`.

SHAPESHIFT personalises agentic websites for the person using them, above an accessible baseline. On the [Open Agentic Web](https://github.com/cognizant-ai-labs/agentic-web), a site publishes what it can *do* — typed actions with schemas and effect levels — separately from how it *looks*. SHAPESHIFT computes a presentation for one person from those declarations, checks every screen before showing it, and leaves the site's own actions, validation and confirmation untouched.

> Status: our entry for the Open Agentic Web Challenge (deadline 2027-01-11), submitted 2026-12-26. This page says what exists, what has been measured, and what has not been done. Where something is not proven by the latest test run, it says "in progress". Nothing is claimed beyond that.

---

## Try it

The rental listing is live: it was deployed on 2026-12-22 from its own repository (commit c75d129), and its home page and agent manifest answered when checked that day. The hotel, taxi and steward were deployed on 2026-12-26 from commit 2eab744. That day each answered its health check, the deploy smoke test (every file served with the bytes and headers it was built with) and the hackathon's Stage 1 check (`check_site.mjs`, run without an Otari key, so its real model request was skipped); one real question through the hotel's model proxy was answered.

| Site | Address | What it is |
| --- | --- | --- |
| Rental listing (the headline Site-mode demo) | `https://shapeshift-listing.vercel.app` | A demonstration copy of a rental listing app, built in its own repository. A visitor can browse places, reserve as a guest, see their trips and cancel. It has an agent manifest and a SHAPESHIFT mode chooser on its home page. It runs on its own fresh database (see Credits) |
| Seabreeze Hotel (the test fixture) | `https://shapeshift-hotel.pages.dev` | A demo hotel (a made-up business). It is the fixture for CI and the Stage 1 check, and it holds the evidence pages below |
| Harbour Taxis | `https://shapeshift-taxi.pages.dev` | A demo taxi service (made up). A peer the Steward can call |
| Steward | `https://shapeshift-steward.pages.dev` | The visitor's own agentic site, which calls the others after the visitor agrees |

Every site is a demonstration. No real booking is made and no money moves. Please do not type real personal details into them.

Demo video (under 2 minutes, narrated by us): [[FILL: public YouTube address]]. A plain-text transcript that also describes what is shown: [[FILL: link to assets/video-transcript.txt once the video is final]].

## Evidence pages

Each demo site serves these pages. They are made by `tools/build-conformance.mjs` from test output, not typed by hand.

- `/conformance` — measured axe results by condition and browser engine, the runtime pin and the hash of every runtime file, the fault tests, model-call counts, and the things not done yet (screen readers, testing with people).
- `/accessibility` — the accessibility statement, including what does not work yet. The head pointer has no gesture accept, and it has not been verified with a real camera.
- `/licenses` — the licence of every package that ships, the model files and the vendored runtime. `npm run check:licenses` rebuilds the list (`THIRD_PARTY.txt`) from the lock file and fails if a shipped package has a licence outside the allowed set.
- `/privacy` — what happens to the information a visitor types.

**Latest results.** CI: [run 52031765544](https://github.com/vishavmehra/ShapeShift/actions/runs/52031765544) on `74be736` (2026-12-27): type check, lint, static guards, unit and property tests, coverage floors, mock evals, the Stage 1 rehearsal, the secret scan and the WebKit end-to-end leg passed; the Chromium leg passed 757 tests and failed 2, and the Firefox leg passed 709 and failed 1. All three failures are one check (a Continue pressed twice advances one step, D-115) that fails only on the CI runner and passes on our machine; we have not found why yet. Model-free booking test (`tests/e2e/gate.spec.ts`, every mode) in the final pass: Chromium 19 of 19, Firefox 19 of 19, WebKit 18 of 19. The WebKit miss was the test driver, not the product (it read a screen while the next one was drawn); after the driver was fixed the WebKit booking tests passed when run alone (9 of 9), but the whole WebKit file has not been run again. Automated axe checks of the original pages: 23 pages, each in Chromium, Firefox and WebKit, light, dark, forced colours, reduced motion and 320 px wide, no violation (run of 2026-12-22). The pages above always show the run they were made from; if this paragraph and a page disagree, the page is right.

## Screenshots

Real screenshots of the demonstration pages, taken by `tools/make-assets.mjs` in Chromium in light colours, at 1440 by 900 and at 390 by 844. They show the first screen of each; they are not a full walkthrough.

### The hotel home page, as it is without SHAPESHIFT

![The Seabreeze Hotel home page as it is without SHAPESHIFT, on a wide screen. A large heading, a short description, a Find a free room form with an arrival date, number of nights and number of guests, and a Show free rooms button. A drawing of an arched window onto the sea is on the right. Below the form is a Book in your own way section with a Standard button.](assets/screenshots/hotel-original-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/hotel-original-390.png). The same Seabreeze Hotel home page on a phone-sized screen. The menu wraps onto three lines, then the heading, the description and the start of the Find a free room form: an arrival date, nights and guests, one question under another.

### The first booking screen in Standard mode

![The hotel's first booking screen in Standard mode, on a wide screen. A card headed When do you arrive? with the example 14 March, three boxes for day, month and year, and a Continue button. The hotel's menu stays at the top.](assets/screenshots/hotel-standard-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/hotel-standard-390.png). The same Standard mode screen on a phone-sized screen. The menu, then the card asking When do you arrive?, with day and month side by side, the year below them, and a Continue button.

### The first booking screen in Large and simple mode

![The first booking screen in Large and simple mode, on a wide screen. A card headed Your arrival day, with plainer wording, larger boxes for day, month and year, and a wide Continue button.](assets/screenshots/hotel-large-simple-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/hotel-large-simple-390.png). The same Large and simple screen on a phone-sized screen. Larger text and boxes: the day and month side by side, the year below, and a Continue button as wide as the card.

### The first booking screen in One step at a time mode

![The first booking screen in One step at a time mode, on a wide screen. A card headed Your arrival day with only this one question: a box for the day and one for the month side by side, the year below, then a wide Continue button.](assets/screenshots/hotel-one-step-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/hotel-one-step-390.png). The same One step at a time screen on a phone-sized screen. One question only, Your arrival day, with the day, month and year boxes stacked one under another and a wide Continue button.

### The conformance and evidence page

![The start of the conformance and evidence page of the hotel demonstration, on a wide screen. A heading, a sentence saying the page reports results and does not claim any page meets a standard, a section on where the numbers come from, and the start of the section on the reference runtime, with the pinned commit and the first file hashes.](assets/screenshots/conformance-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/conformance-390.png). The same conformance and evidence page on a phone-sized screen, in one column: the menu, the heading, the introduction, and the start of the section on where the numbers come from.

### The Steward home page

![The home page of the Steward, on a wide screen. A heading, Your Steward asks other sites for you, a short explanation, and a box headed How you like answers shown with four choices: Tell sites nothing (selected), Standard, Large and simple, and One step at a time.](assets/screenshots/steward-1440.png)

[Phone-sized version, 390 by 844](assets/screenshots/steward-390.png). The same Steward home page on a phone-sized screen: the menu, the heading, the explanation, and the first choices of How you like answers shown, with Tell sites nothing selected.

### The three modes side by side

![The same hotel booking question shown three ways, side by side on phone-sized screens, each labelled below. Standard has the hotel menu and a compact card with day, month and year boxes. Large and simple has larger text and boxes. One step at a time shows one question only, with each box under the last.](assets/modes.png)

## What exists today

- **Site mode** is built for the demo hotel and taxi (the taxi's Site-mode start has not been tried in a browser yet), and the rental listing is deployed with the same three-mode chooser (its own repository carries a browser test for it; this repository does not test it). A flow graph runs every tap with no model call; the site's own confirmation guards each hold and booking. On the hotel's home page a visitor can choose Standard, Large and simple, or One step at a time, and the booking then runs in the engine. The test that counts a full booking's requests to the model proxy, per mode and engine, last gave zero requests in every mode in Chromium and Firefox, and in WebKit once its test driver was fixed (see Latest results). The conformance page on the hotel site shows the current run.
- **Steward mode** is built as a demo site. The visitor's own agent asks the hotel and the taxi as peers, after a consent card. It is deployed (2026-12-26). On production with the real model (three runs, 2026-12-26 and 2026-12-27), asked "Which room can I book at the hotel?", it asks for the dates and the number of people first, as its rules say, so a peer call between the deployed sites has not yet been shown end to end.
- **Bring your own key** is available now (see below).
- **Voice and head-pointer input** are in progress. The code is in the engine, with unit tests, and the shaped screens of the hotel and the taxi are set up to offer each as a control at the foot of the screen, off until the visitor turns it on; the Steward does not offer them. A browser test in three engines, run on the hotel only (the taxi's has not been tried in a browser yet), checks that the controls appear, that nothing is downloaded or asked of the browser until a press, and that a first press asks for no microphone or camera (final pass: Chromium 4 of 4; Firefox and WebKit were not part of the final pass). Neither has been tried with a real microphone or camera in a real browser. By design the head pointer has no gesture accept: a smile or a nod cannot accept anything, and holding still on a button can never reach the accept button of a confirmation dialog.
- **Read aloud** is built into the screens SHAPESHIFT makes in Large and simple and One step at a time. It is off until the visitor turns it on, never runs in Standard, and speaks only with a voice that is on the device. It has not been checked with people or a screen reader.
- **The command line tool** (`packages/cli`) has `build` (the mode plans and a seeded layout search), `audit`, `infer`, `lint`, `floor`, `regress`, `report`, `sign`, `verify` and `keygen`, with unit tests. Its output for the hotel is in `sites/hotel/attest/` (screen plans, the audit of each screen, a regression sweep and an owner report). A CI workflow (`build-attest.yml`) is written to rebuild it and to sign on the main branch, but no audit record is signed yet: the signing key is held only as a CI secret, and no signed record exists.
- **Not built:** runs with real screen readers, and a study with disabled people.

## Two ways to use it

| Mode | Who installs it | What it does |
| --- | --- | --- |
| **Steward mode** | The visitor | The visitor's own agent calls a listed agentic site as a peer, after a consent card, and renders that site's answers in the visitor's chosen form. The site installs nothing. It gets at most a preset label such as `large-simple` (nothing if sharing is off), plus what any website already sees: your IP address, your browser and the page you came from. |
| **Site mode** | The site owner | A flow file (`infer` drafts it from the site's declared actions; the owner reviews it, and `lint` and `build` check it), a small spec file of labels and hints, and the site's own glue: scripts that offer the mode chooser and hand the site's confirmations to SHAPESHIFT's dialog. The hotel's glue is a handful of small scripts in `sites/hotel/js`. Visitors get direct actions with no model in the loop, adapted confirmations and per-screen audit evidence. |

## How it works

![A diagram of how Site mode is built. In the visitor's browser, a flow graph decides every tap with no model call, then a layout solver, a compiler that enforces eight safety rules, and an audit gate run before a screen from the catalog is shown. Taps go through the ports, the only code that touches the unchanged reference runtime, which asks the visitor to confirm. The ports call the site's own actions. Only free-text questions leave for the model proxy and the AI providers, in order: the visitor's own key if one was added, then Nebius, then Anthropic Claude as the last fallback. Steward mode is a separate box.](assets/architecture.svg)

- **Deterministic core, agents at the edges.** A flow graph describes the site's steps and runs every tap with zero model calls. Agents handle only open-ended language: free speech, questions and cross-site calls.
- **One stated exception.** In Site mode no tap calls a model. In Steward mode, picking an option on a peer's screen sends one turn to that peer. That is the stated exception.
- **Ability-based layout.** A solver in the SUPPLE tradition computes screens from a person's pointing ability (Fitts' and Hick–Hyman laws).
- **A layout search at build time.** The build also runs a small, seeded evolutionary search (MAP-Elites, a method from evolutionary computation that keeps the best layout it finds for each kind of screen, viewport and ability instead of one winner). Every layout it keeps must pass the same compiler checks and browser audit as one the solver wrote, no model proposes a layout, and the build records what the search found; this page does not claim that it beats the solver.
- **Design rules the code is written to enforce.** Models never write markup, and a model never decides or performs a booking or any other change: the flow graph and the site's own confirmation do. Prices, dates and other commitment text are fixed copy that a model cannot reword, and names and other personal details are kept out of prompts (they stay in an on-device vault and reach actions only as `sly_data`). Eight compiler invariants are checked in code and property-tested, including information parity ("simpler, never less") and honest labels. We have not proved that no path breaks these rules, and the checks cover only the screens SHAPESHIFT builds.
- **Audited.** Each screen is audited with axe-core in a sandboxed frame before it is shown. Automated tools catch only part of the problems. The hotel's shipped layouts also carry build-time audit records signed with Ed25519 (110 records, signed and verified on 2026-12-26).
- **The runtime stays untouched.** SHAPESHIFT uses only public seams of the reference runtime. CI compares every runtime file with the pinned upstream commit (`59efd72`).

## Privacy

- The needs profile stays on the device. It is never sent to a model, a site or our servers.
- Sites and models get at most a preset label such as `large-simple` (nothing if sharing is off), sent visibly and only after consent. They never get the needs profile or ability values.
- Name and phone or email are never put in a prompt. They go only to the site you book with, as in any booking.
- A question you type in the assistant is sent to an AI service to answer it. The order is the key you added yourself, if you added one (see below); otherwise Nebius, then Anthropic Claude as the last fallback if Nebius is unavailable. We do not keep what you type. Each provider's own terms apply. We read their published terms on 2026-12-22: Nebius's terms in force that day let it store what it receives and use it to train small helper models, unless the account owner opts out, and its terms that take effect on 2026-12-27 say it does not store what it receives by default; Anthropic says it does not train its models on what we send it and deletes it within 30 days unless a safety check flags it or the law requires longer. Treat anything you type in the chat as shared with these companies, and do not type personal details.
- Like every website, the sites and their host (Cloudflare) see your IP address, your browser type and the page you came from. Our question service keeps counts only (how many questions, how long they took) and a scrambled visitor code used to limit overuse. It does not keep your IP address, your cookie or what you type.
- One cookie, `ss_sid`, limits overuse of the question service. Scripts cannot read it, it is sent only to the site that set it, and it ends after a day. There are no analytics, advertising or tracking scripts.
- SHAPESHIFT never detects or fingerprints assistive technology.

## Bring your own key

You can add your own key for Otari, OpenRouter, Google (a key from your own Google account), OpenAI, Groq or Anthropic in the assistant's settings. It is used only if you add it and choose that provider, and we never add or choose one for you. Your questions then go from your browser straight to that provider, and our servers never see the key. Before you do, know these limits:

- **A script on the page could send your key or your chat to one of those providers.** The page's content policy allows connections to seven provider addresses, so that the key can be used. A script that got onto a page could use the same allowance to send your key or your chat to an account of its own at one of those providers. The policy allows scripts only from the site itself, which is the guard against that, but this is a risk we accepted, not one we removed.
- **Use a key with a spending limit**, and one you can revoke at the provider.
- **"Delete setup" does not clear the key from the tab.** The key stays in that tab's session storage until you close the tab. Close it.
- **A provider can echo a masked copy of your key** in an error message, and it can then appear in the chat and in the trace. Do not share a screenshot of either.
- **On a local development address** (`localhost`) the reference runtime copies your saved key setup, keys included, into a cookie for 180 days, which other local apps on that host can read. Use fake keys when developing locally. A deployed site does not do this.

## Owners who install SHAPESHIFT

If you add SHAPESHIFT to your own site (Site mode), please:

1. Do not read `ss-*` storage with your own scripts. The profile is the visitor's.
2. Do not add analytics that capture SHAPESHIFT events.
3. Mention SHAPESHIFT in your privacy notice. The demo sites' notices are a model.
4. Keep your original pages accessible. SHAPESHIFT works above that floor, and the original page stays one step away.

## Testing with people

No testing with disabled people is recorded yet, and no screen-reader session (VoiceOver or NVDA) has been recorded. What exists is automated: axe-core runs on the original pages in three browser engines, fault tests, and property tests of the compiler's safety rules. The conformance page lists the numbers and the dates. When sessions with people have happened, this section will say how many people took part, what they were asked and what we changed, and nothing before then.

## What we never claim

SHAPESHIFT does not claim that any page meets a standard, and no outside body has approved anything here. We publish measured results and what has not been measured: automated results per screen and condition, the fault tests, and the gaps. No VoiceOver or NVDA session has been recorded yet. No testing session with disabled people has been recorded yet. Automated tools find only part of the problems.

## Security

Found a security issue? Please use GitHub's private vulnerability reporting for this repository, and do not open a public issue for it.

- **Where do keys live?** The question service's provider keys are server secrets and are not in this repository. `npm run check` fails if a key-shaped string, a provider address, browser storage or a network call turns up in the engine's source (`check:static`). A key you add yourself stays in your browser (see Bring your own key).
- **What can a page load?** Scripts, styles, images and fonts from the site's own origin only. The content policy has no `unsafe-eval` and no inline script, and it requires Trusted Types. The only other allowance is connecting to seven AI provider addresses so that a visitor's own key can work (the Steward page also allows the three demo sites it can call), and the Bring your own key section says what the provider allowance costs.
- **Can a model's text become part of the page?** Screens are built only from a fixed catalog of elements, and a model chooses among fixed copy keys. It never writes markup.
- **Can the assistant book something by itself?** The hotel's assistant is offered read actions only. The taxi's assistant can propose a booking or a cancellation, and the visitor is asked first. The conformance page lists every action with its effect level.

## Questions judges ask

- **Where do I start?** Open the rental listing (the first row of "Try it") or run the hotel locally ("Getting started"). The hotel is the fixture for CI and for the Stage 1 check.
- **Do I need an account?** No. The demo sites keep no accounts.
- **Is anything really booked?** No. Every site here is a demonstration of a made-up business, and no money moves.
- **Can I see the original page?** Yes. The original pages stay available, one step away from the shaped screens.
- **How do I check the runtime is unmodified?** The conformance page on the hotel site lists the pinned commit and a SHA-256 hash for every runtime file, and `npm run integrity` compares them.
- **Does booking need the AI assistant?** No. In Site mode no tap calls a model; the one exception, stated openly, is that in Steward mode picking an option on a peer's screen sends one turn to that peer. The conformance page shows, per mode and browser engine, how many requests a full booking made to the model proxy; where the test did not pass it says so.
- **What about my data?** See Privacy above. Your settings stay in your browser, and a peer receives at most the name of the layout you chose.

## Repository layout

```
packages/core     SHAPESHIFT engine (browser, ES modules)
packages/cli      shapeshift build | audit | infer | lint | floor | regress | report | sign | verify | keygen
packages/proxy    same-origin model proxy (Cloudflare Pages Functions + Durable Object)
sites/steward     the visitor's Steward (an agentic site)
sites/hotel       demo hotel (Site mode) and the evidence pages
sites/taxi        demo taxi service (a peer site)
tests/            end-to-end (three browser engines), fault injection and runtime-seam tests
tools/            runtime integrity, static guards, build, licence and evidence scripts, git hooks
```

## Getting started

```bash
npm ci
npm run check        # types, lint, static guards, unit and property tests
npm run check:manifest                  # each site's manifest agrees with its actions and network
bash tools/fetch-upstream.sh .cache/agentic-web   # the pinned reference-runtime clone that sites:build needs
npm run sites:build  # build the engine bundle and the sites' agent networks with the spec's agentify-website skill
npm run dev:mock -w @shapeshift/proxy   # the hotel on http://localhost:8881, model proxy in mock mode
npm run check:licenses                  # THIRD_PARTY.txt and the served notices are current
npm run conformance:data:check          # the evidence pages match their data files
```

## Credits and licences

- The Open Agentic Web spec and reference runtime by Cognizant AI Lab and contributors.
- Ability-based interface research by Gajos, Wobbrock and Weld (SUPPLE, SUPPLE++).
- The listing demo is a copy of an earlier Next.js rental site, used with its author's permission; it runs on its own fresh database. What is new there is the agent manifest, the actions, the hardening and the SHAPESHIFT integration.
- axe-core, Playwright and the other open-source projects in `THIRD_PARTY.txt`.
- **AI-assisted development.** This project was built with AI coding assistants, including Claude Code with Anthropic's Claude models, under the project lead's direction. The AI services a visitor's questions can reach are listed under Privacy.
- **Made-up businesses.** Seabreeze Hotel, Harbour Taxis and the rooms, prices and bookings on the demo sites are made up. No money moves.
- **Given back upstream.** We filed two issues in the spec repository: [#314](https://github.com/cognizant-ai-labs/agentic-web/issues/314) (the runtime's "Delete setup" leaves the visitor's key in the tab's session storage) and [#315](https://github.com/cognizant-ai-labs/agentic-web/issues/315) (a way to stop a running turn). Both were open when we last looked, on 2026-12-26.
- **What existed before this project:** the Open Agentic Web spec and its reference runtime (vendored unchanged), the research credited above, and the earlier rental site behind the listing demo.

SHAPESHIFT is MIT-licensed. See [LICENSE](LICENSE). The vendored reference runtime in `sites/*/runtime/` is © Cognizant AI Labs under the Apache License 2.0 (its own `LICENSE.txt` ships beside it) and is kept byte-identical to the pinned upstream commit. The licences of every shipped package, and of the model files, are in `THIRD_PARTY.txt` and on each site's `/licenses` page. Icons and illustrations are in `assets/LICENSES.txt`.
