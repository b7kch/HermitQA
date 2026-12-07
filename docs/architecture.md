# HermitQA Architecture

HermitQA is a local-first, deterministic QA and security assistant built around a Node.js/Express backend (`backend/`) and a React/Vite/Tailwind dashboard (`frontend/`).

## Components

1. **Input & Security Guard (`backend/utils/guard.js`, `backend/utils/ingest.js`, `backend/utils/runtime.js`):**
   - `guard.js` restricts live audits to `http://localhost` / `http://127.0.0.1` and folders strictly inside the workspace root.
   - `ingest.js` validates `https://github.com/<owner>/<repo>` URLs, clones with `--depth 1 --single-branch --no-tags`, enforces 100 MB / 5,000-file limits, strips symlinks, and restricts cleanup to `clones/`.
   - `runtime.js` installs dependencies with `--ignore-scripts` and boots targets on an ephemeral port in `4100–4199`.

2. **Deterministic Audit Engines (`backend/engines/`):**
   - **SAST (`sast.js`):** Scans project files for hardcoded secrets (`sk-`, `AIza`, `ghp_`), exposed `.env`, suspicious filenames, JS/JSON syntax errors, and unsafe `innerHTML =` / `eval(` patterns (`PATTERN_MATCH`).
   - **DAST (`dast.js`):** Uses headless Chromium (Playwright) to check security headers (`Content-Security-Policy`, `X-Frame-Options`, wildcard CORS), fuzz empty forms for HTTP `500` stack traces, test a safe canary DOM XSS payload (`window.__XSS_HIT`), and measure `375x812` mobile overflow (`VERIFIED_RUNTIME`).
   - **Code Flow Graph (`flowGraph.js`):** Uses `acorn` AST parsing to extract Express routes, named functions, local `require()` imports, client `fetch()` calls, and unresolved dynamic calls (`resolved: false`).

3. **Decision Engine (`backend/src/decision/`):**
   - `context.js`, `plan.js`, `prioritize.js`, and `verdict.js` inspect project context, decide which checks to run or skip, rank findings by impact, and compute the release gate.

4. **Core Service Layer (`backend/core/audit.js`):**
   - Orchestrates `mergeIssues`, `buildAuditRun`, `readHistory`, `appendHistory`, and `auditWorkspace({ folderPath, targetUrl })` for both the Express API (`backend/server.js`) and the local MCP server (`mcp/server.js`).

5. **Fix Preview, Verification & PDF Export (`backend/engines/virtualFix.js`, `backend/engines/realVerify.js`, `backend/utils/pdfReport.js`):**
   - `virtualFix.js` renders in-browser **Simulated previews** (`page.route`, `page.addScriptTag`, `page.addStyleTag`).
   - `realVerify.js` copies the target to a temp directory, applies exact find/replace patches (`backend/templates/`), boots the copy on port `4001`, and runs 6 ordered verification gates before any human approval.
   - `pdfReport.js` renders A4 PDF audit reports via Playwright Chromium with HTML escaping (`escapeHtml`) and workspace-guarded screenshot embedding.

6. **Local Stdio MCP Server (`mcp/server.js`):**
   - Exposes `hermitqa_audit`, `hermitqa_flow_graph`, `hermitqa_preview_fix`, and `hermitqa_verify_fix` over stdio JSON-RPC (`console.log` redirected to `stderr`) with zero source-write tools.

7. **Dashboard (`frontend/src/`):**
   - **DEMO mode (`VITE_DEMO_MODE=true`):** Zero backend calls; replays recorded runs from `frontend/public/demo/`.
   - **LIVE mode:** Connects to `http://localhost:5000` (or same-origin when built via `npm run build:local`) for local folder and GitHub repo audits.
