# TandemDesk audit and improvement tracker

Scope of this pass: inspect the repository, record a baseline, and set a prioritised tracker. No product behaviour is changed here. The brief covers thirteen phases, so most of it is recorded below as tracked work rather than implemented in one session.

## Baseline

- `npm ci` succeeds on Node 22.24.0 (`package.json` requires Node 20 or newer).
- `npm test`: 80 of 80 pass, about 9 s.
- `node --check` passes for every tracked `.mjs` and `.js` file.
- There is no lint, type-check or formatter script.
- The codebase is small: about 2,800 lines across `lib/`, `web/` and `bin/`. `web/app.js` is the largest file at 834 lines.

## What already works and should be kept

- **Local-only server.** `lib/server.mjs` binds to `127.0.0.1`, rejects any `Host` header other than the local address, rejects foreign `Origin` headers, and requires a per-launch token compared with `timingSafeEqual`.
- **Keys stay server-side.** The browser receives only a key's source and its last four characters. Keys are read from environment variables or stored in `~/.tandemdesk/keys.json`, and error text is passed through `scrub()` before it is shown or logged.
- **Hardened responses.** Every response has a strict CSP (`default-src 'none'`, `connect-src 'self'`, `frame-ancestors 'none'`), `nosniff`, `no-referrer` and `no-store`.
- **Request limits.** Request bodies are capped at 1 MiB and malformed JSON returns a clear error.
- **Failure isolation.** Each column streams independently. A failing model reports its own error and does not stop the others. Per-column abort is supported.
- **Honest demo.** The built-in demo provider labels itself as canned text.
- **Provider coverage.** Anthropic, OpenAI, Gemini, OpenAI-compatible services, Ollama, LM Studio and command-line agents are already supported.
- **CI.** `.github/workflows/ci.yml` runs `npm ci` and `npm test` on Node 20 and 22 for pushes to `main` and for pull requests.

## Findings

Ordered by how much they affect users and maintainers.

1. **No static checks in CI.** No lint or type-check job exists, and CI runs on Ubuntu only. The app runs on macOS and Windows, and nothing tests those platforms.
2. **No browser-level tests.** The 80 tests cover the server, providers, themes and the installer. Nothing exercises the UI, streaming in the browser, keyboard handling or responsive layouts. The README's preview is a separate build, so it can drift from the real app without anything failing.
3. **No accessibility or visual regression checks.** Nothing verifies contrast, focus order, reduced-motion behaviour or screenshots.
4. **Single large front-end file.** `web/app.js` (834 lines) holds state, rendering and event handling together. This is the main obstacle to the UI work in phase 2.
5. **Preview link not verified.** The README links to `https://velutinous.github.io/tandemdesk/preview/`. I could not check it from this session because that host is blocked here. Whether the profile link's 404 comes from Pages not being enabled, a wrong path, or visibility is unknown until someone checks the repository settings and Pages configuration.
6. **Missing features from the brief.** Not present yet: agent arena, agent teams and workflows, model routing, project memory, a command palette, a Context Inspector, cost forecasting, and per-request performance telemetry beyond the gauges. Some of these need real provider credentials to test end to end.
7. **Not checked in this pass.** Runtime behaviour in a browser, the desk's behaviour at phone width, startup time and memory use. The `scripts/shots.mjs` script can produce screenshots, but it needs a browser and I did not run it.

## Prioritised tracker

Status key: `done` in this PR, `next` is the next session's work, `later` is lower value or depends on approval.

| # | Item | Phase | Status | Notes |
|---|------|-------|--------|-------|
| 1 | Baseline install and test run recorded | 1 | done | 80/80 passing on Node 22 |
| 2 | Add a lint or syntax-check script and run it in CI | 13 | next | Start with `node --check` over tracked files; add a linter only if it is zero-config |
| 3 | Run the test matrix on macOS and Windows | 13 | next | Needs a CI matrix change; no secrets required |
| 4 | Split `web/app.js` into state, render and events modules | 2 | next | Keep behaviour identical; cover with browser tests first |
| 5 | Browser smoke test with Playwright (desk loads, a column streams from the demo provider, stop works) | 13 | next | Uses the preinstalled Chromium; no API keys |
| 6 | Verify the Pages preview and the profile 404 | 12 | blocked | Needs `velutinous.github.io` allowed, or a manual check of Pages settings |
| 7 | Accessibility pass: focus order, contrast, reduced motion | 2, 13 | later | After the split in item 4 |
| 8 | Command palette and keyboard navigation | 2 | later | |
| 9 | Live monitoring for tokens, time to first token and cost, with measured and estimated values labelled | 6 | later | Needs the provider adapters to report usage consistently |
| 10 | Agent Arena with isolated worktrees and verified test results | 4 | later | Large. Needs a design decision on how `patchtrial` is integrated |
| 11 | Multi-model routing, project memory and team workflows | 5, 7, 8 | later | Large. Start with the simplest useful mode (user-selected model plus a fallback list) |

## Not done and why

- **No paid calls.** Nothing here spends provider credits. Provider integration tests should use recorded fixtures or the local demo provider.
- **No publishing.** Visibility, Pages, releases and merging stay with the repository owner.
- **No new dependencies yet.** The project has one runtime dependency (`@anthropic-ai/sdk`). Adding a test or lint toolchain is a separate decision.
