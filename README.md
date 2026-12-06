# HermitQA

![HermitQA](frontend/public/brand/hermitqa-logo.png)

HermitQA runs deterministic QA and security checks on a web app, maps findings onto an AST-parsed **Code Flow Graph**, previews fixes in-browser, and verifies patches on a temp copy through deterministic gates before touching your project.

## What is real and what is recorded

- **Real local engine (`LIVE` mode):** `backend/engines/sast.js`, `backend/engines/dast.js`, `backend/engines/flowGraph.js` (`acorn`), `backend/engines/virtualFix.js`, and `backend/engines/realVerify.js` run locally on `localhost` targets and workspace folders.
- **Hosted demo (`DEMO` mode):** A public website cannot safely run Playwright against arbitrary URLs or read folders on a visitor's machine, so the hosted dashboard (`VITE_DEMO_MODE=true`) makes zero backend calls and replays recorded outputs (`frontend/public/demo/`) captured from the real local engine.

## Run it locally (from a clean clone)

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

Or run the automated verification & recording scripts:

```bash
node scripts/verify-flaws.js
npm run record
node scripts/check-demo.js
```

To build the static hosted demo:

```bash
VITE_DEMO_MODE=true npm run build
```

## What it checks, and what it does not

**Checks:**
1. Hardcoded secrets (`sk-`, `AIza`, `ghp_`), exposed `.env`, bad filenames, and JS/JSON syntax errors (SAST, `PATTERN_MATCH`).
2. Missing `Content-Security-Policy` / `X-Frame-Options` headers and wildcard `Access-Control-Allow-Origin: *` (DAST, `VERIFIED_RUNTIME`).
3. Empty-form fuzzing for HTTP 500 crashes and leaked stack traces (DAST, `VERIFIED_RUNTIME`).
4. Safe canary DOM XSS probe (`<img src=x onerror="window.__XSS_HIT=true">`) and unsafe `innerHTML` / `eval(` sinks (`VERIFIED_RUNTIME` / `PATTERN_MATCH`).
5. Mobile horizontal overflow at `375x812` (`scrollWidth > innerWidth`, `VERIFIED_RUNTIME`).

**Limitations:**
- `NO BLOCKERS DETECTED` means no blockers were found by these checks, not a security guarantee.
- Does not test authenticated/login flows or business-logic flaws.
- The Code Flow Graph is built via static AST parsing (`acorn`); dynamic calls that cannot be resolved by name are marked unresolved (dashed).
- Target guard restricts all scans to `localhost` / `127.0.0.1` and folders inside the workspace root.

## Similar tools

- **ghost-qa:** Autonomous headless-browser QA for AI-generated web apps; HermitQA adds deterministic evidence tags, an AST Code Flow Graph, and gated temp-copy fix verification.
- **BugMonkey:** Pre-launch Playwright QA scanner for student/hackathon teams; HermitQA adds local-first OWASP checks and re-audit verification gates.
- **QA Panda:** Open-source QA agent that logs and fixes bugs; HermitQA keeps checks deterministic and requires temp-copy re-audit gates before applying changes.

## Roadmap

- One-click local patch apply with `.hermitqa-backup/` revert and run-over-run trend history
- `QA_REPORT.md` and `.cursorrules` export from detected findings
- Optional untrusted LLM fix proposer gated by deterministic re-audits, plus an MCP server wrapper
