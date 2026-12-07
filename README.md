# HermitQA

![HermitQA](frontend/public/brand/hermitqa-logo.png)

**Live Hosted Demo:** https://hermit-qa.vercel.app

HermitQA runs deterministic QA and security checks on a web app, maps findings onto an AST-parsed **Code Flow Graph**, previews fixes in-browser, and verifies patches on an isolated temp copy through six ordered gates before touching your project.

## Live Mode vs. Hosted Demo

- **Real local engine (`LIVE` mode):** `backend/engines/sast.js`, `backend/engines/dast.js` (Playwright), `backend/engines/flowGraph.js` (`acorn`), `backend/engines/virtualFix.js`, `backend/engines/realVerify.js`, and `backend/utils/ingest.js` run locally against `localhost` targets, workspace folders, or trusted GitHub repositories cloned to ephemeral local ports (`4100–4199`).
- **Hosted demo (`DEMO` mode):** A public website cannot safely run Playwright against arbitrary URLs or execute cloned repository code, so [hermit-qa.vercel.app](https://hermit-qa.vercel.app) runs with `VITE_DEMO_MODE=true`, makes zero backend calls, and replays recorded outputs (`frontend/public/demo/`) captured from the real local engine.

## Run It Locally (from a clean clone)

```bash
# 1. Install dependencies
npm --prefix demo-app install
npm --prefix backend install
npm --prefix frontend install

# 2. Install Playwright Chromium (once)
npx --prefix backend playwright install chromium

# 3. Terminal 1: start the intentionally buggy demo app (port 4000)
npm run demo

# 4. Terminal 2: start the audit backend (port 5000)
npm run audit

# 5. Terminal 3: start the dashboard in LIVE mode (port 5173)
npm --prefix frontend run dev
```

### Verification & Recording Scripts

```bash
# Verify 5/5 planted flaws in demo-app and 0/5 in demo-app-fixed
node scripts/verify-flaws.js

# Verify GitHub clone safety controls (URL guard, --ignore-scripts, size/file limits, cleanup)
npm run test:clone-safety

# Re-record sample app runs, flow graphs, previews, and gate verifications
npm run record

# Verify all recorded demo JSON & screenshot paths (< 10 MB)
node scripts/check-demo.js

# Build the static hosted demo
VITE_DEMO_MODE=true npm run build
```

## What It Checks & Benchmark Coverage

**Checks:**
1. **SAST (`PATTERN_MATCH`):** Hardcoded secrets (`sk-`, `AIza`, `ghp_`), exposed `.env`, suspicious filenames, JS/JSON syntax errors, and unsafe `innerHTML =` / `eval(` sinks.
2. **DAST (`VERIFIED_RUNTIME`):** Missing `Content-Security-Policy` / `X-Frame-Options` headers and wildcard `Access-Control-Allow-Origin: *`, empty-form fuzzing for HTTP `500` crashes and leaked stack traces, safe canary DOM XSS (`<img src=x onerror="window.__XSS_HIT=true">`), and `375x812` mobile horizontal overflow.
3. **Code Flow Graph:** Static AST parsing (`acorn`) mapping routes, functions, imports, client `fetch()` calls, blast radius, and unresolved dynamic calls (dashed edges).
4. **Fix Verification:** In-browser **Simulated preview** (`virtualFix.js`) plus isolated port `4001` temp-copy re-audit (`realVerify.js`) enforcing `patch_valid`, `syntax`, `app_boots`, `bug_gone`, `no_regressions`, and `behavior_preserved`.

**Validated on two apps:**
- **`demo-app` (5 planted flaws):** 5/5 detected (`DO NOT SHIP`); `demo-app-fixed` passes 0/5 (`NO BLOCKERS DETECTED`).
- **`hermitqa-mock-notes` (7 planted items):** 5 core flaws + 1 expected `eval()` pattern-match false alarm detected, 1 authorization/ownership gap (`GET /api/notes/:id`) documented as an expected miss under *Not checked*; curated patches pass 6/6 gates and a deliberately bad patch is rejected at `behavior_preserved`.

**Limitations:**
- `NO BLOCKERS DETECTED` means no blockers were found by these checks, not a security guarantee.
- Does not test authenticated/login flows or business-logic authorization flaws.
- Fixes are curated for benchmark templates; for other repos, HermitQA reports findings with reproduce commands and fix prompts.
- Target guard restricts all scans to `localhost` / `127.0.0.1` and folders inside the workspace root.

## Roadmap

- One-click local patch apply with `.hermitqa-backup/` revert and run-over-run trend history
- `QA_REPORT.md` and `.cursorrules` export from detected findings
- Optional untrusted LLM fix proposer gated by deterministic re-audits, plus an MCP server wrapper
