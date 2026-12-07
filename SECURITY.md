# HermitQA Security & Threat Model

## 1. Trust Boundaries

- **Local-only backend:** `backend/server.js` binds to `127.0.0.1:5000`, limits JSON bodies to `100kb`, restricts CORS to local dashboard origins (`localhost:5173`, `127.0.0.1:5173`), sets `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`, and rate-limits `/api/*`.
- **Target guard (`backend/utils/guard.js`):** All audit and verification endpoints reject any URL whose hostname is not `localhost` or `127.0.0.1`, and reject any folder path resolving outside the workspace root.
- **Hosted demo (`VITE_DEMO_MODE=true` & `process.env.VERCEL`):** The frontend makes zero backend calls, never clones repositories, and only replays static JSON, screenshots, and `report.pdf` from `frontend/public/demo/`. On the backend, when `process.env.VERCEL` is set, `/api/*` returns HTTP `403` (`"Live audits are disabled on the hosted demo. Run HermitQA locally."`).
- **Prompt injection via finding text in MCP responses (`mcp/server.js`):** Finding titles and targets originate from untrusted audited code. `hermitqa_audit` caps findings at 15, truncates `title` and `target` to 200 characters, includes an explicit data-only `note`, and exposes zero file-writing tools.
- **Untrusted HTML in PDF reports (`backend/utils/pdfReport.js`):** All interpolated strings (finding titles, targets, evidence, reproducible commands, debug logs, and node labels) are escaped through a shared `escapeHtml` helper before rendering with headless Chromium.

## 2. GitHub Clone Safety Rules (`backend/utils/ingest.js`, `backend/utils/runtime.js`)

- Only `https://github.com/<owner>/<repo>` URLs are accepted (no `http:`, `ssh:`, `file:`, credentials, `@`, or query strings).
- `git` and `npm` are invoked via `execFile` / `spawn` with fixed argument arrays—never shell strings built from user input.
- Clones use `--depth 1 --single-branch --no-tags`, a 60s timeout, `GIT_TERMINAL_PROMPT=0`, a 100 MB / 5,000-file cap, and strip all symlinks.
- Dependencies are installed with `--ignore-scripts --no-audit --no-fund` so `preinstall` / `postinstall` hooks cannot execute.
- Cloned code is only started after explicit user confirmation (`trusted === true`), runs on `127.0.0.1` (`4100–4199`), and is deleted in `finally` blocks and on server startup (`cleanupClone` refuses paths outside `clones/`).

## 3. Intentionally Vulnerable Test Fixtures

- `demo-app/` and `demo-app-fixed/` are intentionally vulnerable/reference test targets containing fake placeholder keys (`sk-demo-...`) for deterministic QA verification (`scripts/verify-flaws.js`).
- They are excluded from self-scans (`scripts/scan-self.js`) and should only be started locally on `localhost:4000` for audits and tests.

## 4. Reporting Security Issues

If you discover a security issue in HermitQA's guard, clone pipeline, or backend, please open a GitHub issue or contact the repository maintainer before public disclosure.
