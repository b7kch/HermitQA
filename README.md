# HermitQA

HermitQA runs deterministic QA and security checks on a web app, labels each finding as verified or pattern match, and gives a reproduce command and a fix prompt.

## What is real and what is recorded

- **Real local engine:** `backend/engines/sast.js` and `backend/engines/dast.js` run locally against `localhost` targets and workspace folders, producing deterministic AuditRun JSON and PNG screenshots. `backend/engines/virtualFix.js` (simulated in-browser preview) and `backend/engines/realVerify.js` (temp-copy patching on port `4001` + re-audit gates) also run locally.
- **Hosted demo:** A public website cannot safely run Playwright against arbitrary URLs or read folders on a visitor's machine, so the hosted dashboard runs in demo mode and replays a recorded run (`frontend/public/demo/run-001.json`, `run-001-fixes.json`, `run-002-fixed.json`, and `screenshots/`) captured from the real local engine.

## Run it locally

```bash
# 1. Install dependencies
npm --prefix demo-app install
npm --prefix backend install
npm --prefix frontend install

# 2. Install Playwright Chromium (once)
npx --prefix backend playwright install chromium

# 3. Start the intentionally buggy demo app (port 4000)
npm run demo

# 4. In a second terminal, start the audit backend (port 5000)
npm run audit

# 5. Or run the flaw verifier / full recording script end-to-end
node scripts/verify-flaws.js
npm run record
```

To run the fixed demo app instead (same port `4000`, stop `npm run demo` first):

```bash
npm run demo:fixed
```

To build the static demo-mode dashboard:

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
- Not a security guarantee (`NO BLOCKERS DETECTED` means no blockers found by these checks, not "secure").
- Does not test authenticated/login flows or business-logic flaws.
- Only scans `localhost`/`127.0.0.1` URLs and folders inside the workspace root.

## Similar tools

- **ghost-qa:** Autonomous headless-browser QA for AI-generated web apps; HermitQA focuses on deterministic checks, evidence labels, and verified re-audit gates.
- **BugMonkey:** Pre-launch Playwright QA scanner for student/hackathon teams; HermitQA adds local-first OWASP checks and temp-copy fix verification.
- **QA Panda:** Open-source QA agent that logs and fixes bugs; HermitQA keeps checks deterministic and requires re-audit gates before applying changes.

## Roadmap

- Live SSE Audit Graph (`@xyflow/react`) and run-over-run trend history
- One-click verified patch application with `.hermitqa-backup/` revert
- Optional untrusted LLM fix proposer gated by deterministic re-audits
